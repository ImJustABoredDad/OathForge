import {
  BufferAttribute,
  DataTexture,
  DoubleSide,
  FloatType,
  GLSL3,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  NearestFilter,
  NormalBlending,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
  type Camera,
  type IUniform,
  type Texture
} from 'three'
import type { EmitterTracks, LifeCurve, M2Animation, M2Model, ParticleEmitter } from '@shared/model'
import { makeAdditive } from './blending'
import { sample, sampleCurve, trackTime } from './tracks'

/**
 * M2 particle emitters, simulated on the GPU. The CPU only spawns: each new particle's start
 * (position and velocity in its emitter's frame), birth time, life and spin go into a ring
 * buffer once. The vertex shader works out the rest from its age every frame: the motion
 * (speed, gravity, drag, wind, closed form), the frame it moves with (the model, or the
 * emitter's bone for FLAG_DONT_TRAIL), the camera-facing quad, and the colour, alpha, size
 * and texture cell over its life (each emitter's life curves baked into a texture). Close to
 * the client, not exact.
 */

/** Flags of M2Particle (wowdev.wiki). */
const FLAG_DONT_TRAIL = 0x10
const FLAG_XY_QUAD = 0x1000
const FLAG_RANDOM_CELL = 0x10000
/** Most particles one emitter spawns in one step. */
const MAX_SPAWN = 200
/** Life curves are baked at this many points (life 0 … 1). */
const CURVE_STEPS = 32
/** Texels per emitter frame: its matrix (4 columns) and (world scale, live, 0, 0). */
const FRAME_TEXELS = 5

const VERTEX = /* glsl */ `
uniform float uTime;
uniform vec3 uRight;
uniform vec3 uUp;
uniform sampler2D uCurves;
uniform sampler2D uFrames;
in vec2 corner;
// Per particle: start position and velocity (emitter frame), (birth, life, frame slot, curve row),
// (spin, spin rate, scale, fixed cell or -1), (wind, gravity), (drag, XY quad, columns, rows).
in vec3 aPos;
in vec3 aVel;
in vec4 aTime;
in vec4 aSpin;
in vec4 aWind;
in vec4 aMisc;
out vec2 vUv;
out vec4 vColor;

vec4 curve(int row, float life) {
  float at = clamp(life, 0.0, 1.0) * ${CURVE_STEPS - 1}.0;
  int i = int(floor(at));
  int j = min(i + 1, ${CURVE_STEPS - 1});
  return mix(texelFetch(uCurves, ivec2(i, row), 0), texelFetch(uCurves, ivec2(j, row), 0), at - float(i));
}

void main() {
  float age = uTime - aTime.x;
  float life = age / aTime.y;
  int slot = int(aTime.z);
  vec4 extra = texelFetch(uFrames, ivec2(4, slot), 0);
  if (life < 0.0 || life >= 1.0 || extra.y < 0.5) {
    // Not born yet, dead, or its emitter is gone: outside the clip volume.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0);
    vColor = vec4(0.0);
    return;
  }
  // dv/dt = -g·z - k·v, integrated: the same motion the client steps frame by frame.
  float k = aMisc.x;
  vec3 g = vec3(0.0, 0.0, aWind.w);
  vec3 p;
  if (k > 0.0001) {
    vec3 a = aVel + g / k;
    p = aPos + a * (1.0 - exp(-k * age)) / k - (g / k) * age;
  } else {
    p = aPos + aVel * age - 0.5 * g * age * age;
  }
  p += aWind.xyz * age;
  mat4 frame = mat4(
    texelFetch(uFrames, ivec2(0, slot), 0),
    texelFetch(uFrames, ivec2(1, slot), 0),
    texelFetch(uFrames, ivec2(2, slot), 0),
    texelFetch(uFrames, ivec2(3, slot), 0)
  );
  vec3 c = (frame * vec4(p, 1.0)).xyz;

  int row = int(aTime.w) * 2;
  vec4 color = curve(row, life);
  vec4 shape = curve(row + 1, life);
  float sx = shape.x * aSpin.z * extra.x;
  float sy = shape.y * aSpin.z * extra.x;
  vec3 right = uRight;
  vec3 up = uUp;
  if (aMisc.y > 0.5) {
    // Flat in the model's XY plane.
    right = normalize(mat3(frame) * vec3(1.0, 0.0, 0.0));
    up = normalize(mat3(frame) * vec3(0.0, 1.0, 0.0));
  }
  float spin = aSpin.x + aSpin.y * age;
  float cs = cos(spin);
  float sn = sin(spin);
  vec3 r = right * cs + up * sn;
  vec3 u = up * cs - right * sn;
  vec3 world = c + r * corner.x * sx + u * corner.y * sy;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);

  float cols = aMisc.z;
  float rows = aMisc.w;
  float cell = aSpin.w >= 0.0 ? aSpin.w : mod(floor(shape.z), max(1.0, cols * rows));
  float u0 = mod(cell, cols) / cols;
  float v0 = floor(cell / cols) / rows;
  vUv = vec2(u0 + (corner.x + 1.0) * 0.5 / cols, v0 + (1.0 - corner.y) * 0.5 / rows);
  vColor = vec4(color.rgb, clamp(color.a, 0.0, 1.0));
}
`

const FRAGMENT = /* glsl */ `
uniform sampler2D map;
uniform bool uHasMap;
uniform float uAlphaTest;
in vec2 vUv;
in vec4 vColor;
out vec4 outColor;

void main() {
  vec4 color = vColor;
  if (uHasMap) color *= texture(map, vUv);
  if (color.a < uAlphaTest) discard;
  outColor = linearToOutputTexel(color);
}
`

/** Each emitter's life curves, baked into two rows: (r, g, b, alpha) and (width, height, cell, 0). */
class CurveAtlas {
  readonly uniform: IUniform<DataTexture> = { value: CurveAtlas.make(64) }
  private readonly rows = new WeakMap<ParticleEmitter, number>()
  private used = 0

  private static make(defs: number): DataTexture {
    const texture = new DataTexture(
      new Float32Array(CURVE_STEPS * defs * 2 * 4),
      CURVE_STEPS,
      defs * 2,
      RGBAFormat,
      FloatType
    )
    texture.magFilter = NearestFilter
    texture.minFilter = NearestFilter
    texture.needsUpdate = true
    return texture
  }

  /** The emitter's row pair (baked the first time). */
  row(def: ParticleEmitter): number {
    let row = this.rows.get(def)
    if (row !== undefined) return row
    row = this.used++
    const capacity = this.uniform.value.image.height / 2
    if (row >= capacity) {
      const bigger = CurveAtlas.make(capacity * 2)
      ;(bigger.image.data as Float32Array).set(this.uniform.value.image.data as Float32Array)
      this.uniform.value.dispose()
      this.uniform.value = bigger
    }
    const data = this.uniform.value.image.data as Float32Array
    const at = (r: number, step: number): number => ((row! * 2 + r) * CURVE_STEPS + step) * 4
    const c = (curve: LifeCurve, life: number, i: number, fallback: number): number =>
      sampleCurve(curve, life, i, fallback)
    for (let s = 0; s < CURVE_STEPS; s++) {
      const life = s / (CURVE_STEPS - 1)
      const o = at(0, s)
      data[o] = c(def.color, life, 0, 255) / 255
      data[o + 1] = c(def.color, life, 1, 255) / 255
      data[o + 2] = c(def.color, life, 2, 255) / 255
      data[o + 3] = c(def.alpha, life, 0, 1)
      const q = at(1, s)
      const sx = c(def.scale, life, 0, 1)
      data[q] = sx
      data[q + 1] = c(def.scale, life, 1, sx)
      data[q + 2] = c(def.headCell, life, 0, 0)
    }
    this.uniform.value.needsUpdate = true
    this.rows.set(def, row)
    return row
  }

  dispose(): void {
    this.uniform.value.dispose()
  }
}

/** Every emitter's frame (matrix, world scale, live), a row each, written every frame. */
class FrameTable {
  readonly uniform: IUniform<DataTexture> = { value: FrameTable.make(64) }
  /** Free rows, and when each may be used again (its last particle is dead by then). */
  private readonly free: { row: number; at: number }[] = []
  private used = 0

  private static make(rows: number): DataTexture {
    const texture = new DataTexture(
      new Float32Array(FRAME_TEXELS * rows * 4),
      FRAME_TEXELS,
      rows,
      RGBAFormat,
      FloatType
    )
    texture.magFilter = NearestFilter
    texture.minFilter = NearestFilter
    texture.needsUpdate = true
    return texture
  }

  take(now: number): number {
    const i = this.free.findIndex((f) => f.at <= now)
    if (i >= 0) return this.free.splice(i, 1)[0]!.row
    const row = this.used++
    const capacity = this.uniform.value.image.height
    if (row >= capacity) {
      const bigger = FrameTable.make(capacity * 2)
      ;(bigger.image.data as Float32Array).set(this.uniform.value.image.data as Float32Array)
      this.uniform.value.dispose()
      this.uniform.value = bigger
    }
    return row
  }

  /** Hides the row's particles at once; the row is reused after `until` (their last death). */
  give(row: number, until: number): void {
    const data = this.uniform.value.image.data as Float32Array
    data[(row * FRAME_TEXELS + 4) * 4 + 1] = 0
    this.free.push({ row, at: until })
  }

  write(row: number, frame: Matrix4, worldScale: number): void {
    const data = this.uniform.value.image.data as Float32Array
    const o = row * FRAME_TEXELS * 4
    data.set(frame.elements, o)
    data[o + 16] = worldScale
    data[o + 17] = 1
  }

  dispose(): void {
    this.uniform.value.dispose()
  }
}

/** Instanced per-particle attributes, in floats. */
const ATTRIBUTES = [
  ['aPos', 3],
  ['aVel', 3],
  ['aTime', 4],
  ['aSpin', 4],
  ['aWind', 4],
  ['aMisc', 4]
] as const
type AttributeName = (typeof ATTRIBUTES)[number][0]

/** What a new particle starts with. */
export interface Spawn {
  pos: Vector3
  vel: Vector3
  birth: number
  life: number
  slot: number
  row: number
  spin: number
  spinRate: number
  scale: number
  cell: number
  wind: [number, number, number]
  gravity: number
  drag: number
  xyQuad: boolean
  cols: number
  rows: number
}

/** What particles of one texture and blend are drawn with (`shared`: the uniforms all of them have in common). */
export function createParticleMaterial(
  blend: number,
  texture: Texture | null,
  shared: Record<string, IUniform>
): ShaderMaterial {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      ...shared,
      map: { value: texture },
      uHasMap: { value: !!texture },
      uAlphaTest: { value: blend === 1 ? 0.3 : 0.01 }
    },
    transparent: blend !== 0,
    blending: NormalBlending,
    depthWrite: false,
    side: DoubleSide,
    // One pass: three draws transparent two-sided things twice (back, then front).
    forceSinglePass: true
  })
  if (blend >= 3) makeAdditive(material)
  return material
}

/** The particles of every emitter that draws with one texture and blend: one instanced draw. */
class Batch {
  readonly mesh: Mesh
  private readonly geometry = new InstancedBufferGeometry()
  private readonly material: ShaderMaterial
  private capacity = 0
  private arrays = {} as Record<AttributeName, Float32Array>
  /** When each slot's particle dies (a slot is reused once it has). */
  private deaths = new Float32Array(0)
  private next = 0
  /** Slots written since the last upload. */
  private dirtyFrom = Infinity
  private dirtyTo = -1
  /** The last death of any particle in it: past that, nothing to draw. */
  lastDeath = 0

  constructor(texture: Texture | null, blend: number, shared: Record<string, IUniform>) {
    this.material = createParticleMaterial(blend, texture, shared)
    this.geometry.setAttribute('corner', new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2))
    this.geometry.setIndex([0, 1, 2, 0, 2, 3])
    this.grow(256)
    this.mesh = new Mesh(this.geometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
  }

  add(s: Spawn): void {
    let i = this.next
    // The slot's particle still lives: make room (new slots after the old ones).
    if (this.deaths[i]! > s.birth) {
      i = this.capacity
      this.grow(this.capacity * 2)
    }
    this.next = (i + 1) % this.capacity
    this.deaths[i] = s.birth + s.life
    this.lastDeath = Math.max(this.lastDeath, s.birth + s.life)
    const a = this.arrays
    a.aPos.set([s.pos.x, s.pos.y, s.pos.z], i * 3)
    a.aVel.set([s.vel.x, s.vel.y, s.vel.z], i * 3)
    a.aTime.set([s.birth, s.life, s.slot, s.row], i * 4)
    a.aSpin.set([s.spin, s.spinRate, s.scale, s.cell], i * 4)
    a.aWind.set([s.wind[0], s.wind[1], s.wind[2], s.gravity], i * 4)
    a.aMisc.set([s.drag, s.xyQuad ? 1 : 0, s.cols, s.rows], i * 4)
    this.dirtyFrom = Math.min(this.dirtyFrom, i)
    this.dirtyTo = Math.max(this.dirtyTo, i)
  }

  /** Uploads the slots written this frame; hidden once everything in it is dead. */
  finish(now: number): void {
    this.mesh.visible = this.lastDeath > now
    if (this.dirtyTo < 0) return
    for (const [name, size] of ATTRIBUTES) {
      const attr = this.geometry.attributes[name] as InstancedBufferAttribute
      attr.clearUpdateRanges()
      attr.addUpdateRange(this.dirtyFrom * size, (this.dirtyTo - this.dirtyFrom + 1) * size)
      attr.needsUpdate = true
    }
    this.dirtyFrom = Infinity
    this.dirtyTo = -1
  }

  private grow(capacity: number): void {
    const old = this.capacity
    const arrays = {} as Record<AttributeName, Float32Array>
    for (const [name, size] of ATTRIBUTES) {
      arrays[name] = new Float32Array(capacity * size)
      if (old) arrays[name].set(this.arrays[name])
    }
    const deaths = new Float32Array(capacity)
    deaths.set(this.deaths)
    this.arrays = arrays
    this.deaths = deaths
    this.capacity = capacity
    this.geometry.dispose()
    for (const [name, size] of ATTRIBUTES)
      this.geometry.setAttribute(name, new InstancedBufferAttribute(arrays[name], size))
    this.geometry.instanceCount = capacity
    // Everything is uploaded with the new buffers.
    this.dirtyFrom = Infinity
    this.dirtyTo = -1
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}

/**
 * Where particle systems draw: one instanced mesh per texture and blend, shared by every
 * emitter that uses them, so hundreds of emitters cost a handful of draws and no per-particle
 * work on the CPU. Each frame: begin(camera), update the systems, end().
 */
export class ParticleBatches {
  readonly root = new Group()
  private readonly batches = new Map<string, Batch>()
  private readonly textureIds = new WeakMap<Texture, number>()
  private nextId = 1
  private readonly start = performance.now()
  readonly curves = new CurveAtlas()
  readonly frames = new FrameTable()
  private readonly shared: Record<string, IUniform>

  constructor() {
    this.root.name = 'particles'
    this.root.matrixAutoUpdate = false
    this.shared = {
      uTime: { value: 0 },
      uRight: { value: new Vector3(1, 0, 0) },
      uUp: { value: new Vector3(0, 1, 0) },
      uCurves: this.curves.uniform,
      uFrames: this.frames.uniform
    }
  }

  /** Seconds since these batches were made: the particles' clock. */
  get now(): number {
    return (performance.now() - this.start) / 1000
  }

  batch(texture: Texture | null, blend: number): Batch {
    let id = 0
    if (texture) {
      id = this.textureIds.get(texture) ?? 0
      if (!id) this.textureIds.set(texture, (id = this.nextId++))
    }
    const key = `${id}|${blend}`
    let batch = this.batches.get(key)
    if (!batch) {
      batch = new Batch(texture, blend, this.shared)
      this.batches.set(key, batch)
      this.root.add(batch.mesh)
    }
    return batch
  }

  /** Before the frame's updates: the clock and the camera's axes (particles face it). */
  begin(camera: Camera): void {
    this.shared.uTime!.value = this.now
    camera.updateMatrixWorld()
    ;(this.shared.uRight!.value as Vector3).setFromMatrixColumn(camera.matrixWorld, 0).normalize()
    ;(this.shared.uUp!.value as Vector3).setFromMatrixColumn(camera.matrixWorld, 1).normalize()
  }

  /** Uploads what was spawned and the frames; drops batches long dead (their textures may be gone). */
  end(): void {
    const now = this.now
    this.frames.uniform.value.needsUpdate = true
    for (const [key, b] of this.batches) {
      b.finish(now)
      if (now - b.lastDeath > 30) {
        this.root.remove(b.mesh)
        b.dispose()
        this.batches.delete(key)
      }
    }
  }

  dispose(): void {
    for (const b of this.batches.values()) b.dispose()
    this.batches.clear()
    this.root.clear()
    this.curves.dispose()
    this.frames.dispose()
  }
}

class Emitter {
  private pending = 0
  private readonly local = new Matrix4()
  private readonly frame = new Matrix4()
  private readonly tmp = new Vector3()
  /** Its row in the frame table (-1 until it first runs). */
  private slot = -1
  private lastDeath = 0

  constructor(
    private readonly model: M2Model,
    private readonly def: ParticleEmitter,
    private readonly index: number,
    private readonly texture: Texture | null
  ) {}

  /** Parameter `name` at this moment (sequence track, else global, else `fallback`). */
  private param(
    tracks: EmitterTracks | undefined,
    globals: EmitterTracks | undefined,
    name: keyof EmitterTracks,
    time: number,
    global: number,
    fallback: number
  ): number {
    const track = tracks?.[name] ?? globals?.[name]
    return track ? sample(track, trackTime(this.model, track, time, global)) : fallback
  }

  update(
    dt: number,
    time: number,
    global: number,
    animation: M2Animation | null,
    bones: Matrix4[],
    world: Matrix4,
    batches: ParticleBatches,
    /** False: only follow the model (the caller spawns for this emitter less often). */
    simulate: boolean
  ): void {
    const def = this.def
    const now = batches.now
    if (this.slot < 0) this.slot = batches.frames.take(now)

    // Emitter frame: bone matrix × emitter position. Particles move in the model's frame, or
    // with FLAG_DONT_TRAIL in the emitter's (they follow the bone).
    const bone = bones[def.bone]
    this.local.makeTranslation(def.position[0], def.position[1], def.position[2])
    if (bone) this.local.premultiply(bone)
    const trail = !(def.flags & FLAG_DONT_TRAIL)
    if (trail) this.frame.copy(world)
    else this.frame.multiplyMatrices(world, this.local)
    batches.frames.write(this.slot, this.frame, this.tmp.setFromMatrixScale(world).x)
    if (!simulate) return

    const tracks = animation?.extra?.emitters[this.index]
    const globals = this.model.globalExtra?.emitters[this.index]
    const p = (name: keyof EmitterTracks, fallback: number): number =>
      this.param(tracks, globals, name, time, global, fallback)

    const enabled = p('enabled', 1) > 0
    const rate = Math.max(0, p('emissionRate', 0) * (1 + (Math.random() * 2 - 1) * def.rateVary))
    if (enabled && dt > 0) this.pending += rate * dt
    else this.pending = 0
    const spawn = Math.min(Math.floor(this.pending), MAX_SPAWN)
    this.pending -= Math.floor(this.pending)
    if (spawn <= 0) return

    const speed = p('speed', 0)
    const speedVar = p('speedVariation', 0)
    const vertical = p('verticalRange', 0)
    const horizontal = p('horizontalRange', 0)
    const lifespan = p('lifespan', 1)
    const length = p('areaLength', 0)
    const width = p('areaWidth', 0)
    const zSource = p('zSource', 0)
    const gravity = p('gravity', 0)
    const batch = batches.batch(this.texture, def.blend)
    const row = batches.curves.row(def)
    const cells = def.rows * def.cols
    for (let s = 0; s < spawn; s++) {
      // Spread: tilt from +Z towards +Y by ±vertical, then turn about Z by ±horizontal.
      // A full vertical range with no horizontal range is a ring in the YZ plane (Noggit's
      // CalcSpreadMatrix), which is how mage portals swirl in their own plane.
      const polar = (Math.random() * 2 - 1) * vertical
      const azimuth = (Math.random() * 2 - 1) * horizontal
      const dir = new Vector3(
        -Math.sin(polar) * Math.sin(azimuth),
        Math.sin(polar) * Math.cos(azimuth),
        Math.cos(polar)
      )
      const pos = new Vector3()
      if (def.emitterType === 2) pos.copy(dir).multiplyScalar(length + Math.random() * (width - length))
      else pos.set((Math.random() - 0.5) * length, (Math.random() - 0.5) * width, 0)
      if (zSource > 0)
        dir
          .copy(pos)
          .sub(this.tmp.set(0, 0, zSource))
          .normalize()
      const vel = dir
      if (trail) {
        // Into the model's frame now: the particle stays where it was let go.
        pos.applyMatrix4(this.local)
        vel.transformDirection(this.local)
      }
      vel.multiplyScalar(speed * (1 + (Math.random() * 2 - 1) * speedVar))
      const life = Math.max(0.01, lifespan * (1 + (Math.random() * 2 - 1) * def.lifespanVary))
      this.lastDeath = Math.max(this.lastDeath, now + life)
      batch.add({
        pos,
        vel,
        birth: now,
        life,
        slot: this.slot,
        row,
        spin: def.baseSpin + Math.random() * def.baseSpinVary,
        spinRate: def.spin + (Math.random() * 2 - 1) * def.spinVary,
        scale: 1 + (Math.random() * 2 - 1) * def.scaleVary,
        cell: def.flags & FLAG_RANDOM_CELL ? Math.floor(Math.random() * cells) : -1,
        wind: def.wind,
        gravity,
        drag: Math.max(0, def.drag),
        xyQuad: !!(def.flags & FLAG_XY_QUAD),
        cols: def.cols,
        rows: def.rows
      })
    }
  }

  /** How far particles reach from the emitter, for framing the camera. */
  reach(animation: M2Animation | null): number {
    const tracks = animation?.extra?.emitters[this.index]
    const globals = this.model.globalExtra?.emitters[this.index]
    const p = (name: keyof EmitterTracks, fallback: number): number => this.param(tracks, globals, name, 0, 0, fallback)
    let scale = 0
    for (let k = 0; k < this.def.scale.values.length; k++) scale = Math.max(scale, Math.abs(this.def.scale.values[k]!))
    const travel = Math.abs(p('speed', 0)) * (1 + Math.abs(p('speedVariation', 0))) * p('lifespan', 1)
    return Math.min(30, travel + scale + Math.max(p('areaLength', 0), p('areaWidth', 0)))
  }

  /** Its particles go at once; its frame row is reused after the last would have died. */
  release(batches: ParticleBatches): void {
    if (this.slot < 0) return
    batches.frames.give(this.slot, Math.max(this.lastDeath, batches.now))
    this.slot = -1
  }
}

/**
 * Every emitter of one model in the scene. Given shared batches, it spawns into them (the
 * caller runs begin/end around the frame's updates); otherwise it has its own, shown by `root`.
 */
export class ParticleSystem {
  private readonly emitters: Emitter[]
  private readonly batches: ParticleBatches
  private readonly ownBatches: boolean

  constructor(model: M2Model, textureFor: (index: number, blend: number) => Texture | null, batches?: ParticleBatches) {
    this.emitters = (model.particles ?? []).map(
      (def, i) => new Emitter(model, def, i, textureFor(def.texture, def.blend))
    )
    this.ownBatches = !batches
    this.batches = batches ?? new ParticleBatches()
  }

  /** What to add to the scene when the system has its own batches. */
  get root(): Group {
    return this.batches.root
  }

  update(
    dt: number,
    time: number,
    global: number,
    animation: M2Animation | null,
    bones: Matrix4[],
    world: Matrix4,
    camera: Camera,
    /** False: follow the model without spawning (`dt` is ignored). */
    simulate = true
  ): void {
    if (this.ownBatches) this.batches.begin(camera)
    for (const e of this.emitters) e.update(dt, time, global, animation, bones, world, this.batches, simulate)
    if (this.ownBatches) this.batches.end()
  }

  /** Emitter positions (model space) with how far their particles reach. */
  extents(model: M2Model, bones: Matrix4[], animation: M2Animation | null): { at: Vector3; reach: number }[] {
    return this.emitters.map((e, i) => {
      const def = model.particles![i]!
      const at = new Vector3(...def.position)
      const bone = bones[def.bone]
      if (bone) at.applyMatrix4(bone)
      return { at, reach: e.reach(animation) }
    })
  }

  dispose(): void {
    for (const e of this.emitters) e.release(this.batches)
    if (this.ownBatches) this.batches.dispose()
  }
}
