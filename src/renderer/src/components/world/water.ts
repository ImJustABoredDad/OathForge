import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  DataArrayTexture,
  DoubleSide,
  GLSL3,
  LinearFilter,
  Mesh,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  type Color,
  type Matrix4
} from 'three'
import type { LiquidFrames, LiquidMesh, MapLighting } from '@shared/world'
import { LIGHTING_GLSL, type WorldUniforms } from './lighting'
import type { RequestQueue } from './queue'
import { worldData } from './world-data'

/**
 * Liquids (MH2O and WMO liquids) and the sky. Each liquid type has its own material: its
 * animated texture (LiquidType.dbc's frames, when the client has them) over the map's water
 * colours, which come from the light by depth. Magma and slime glow.
 */

/** Frames per second of a liquid's animation (the client's is about this). */
const FRAME_RATE = 15
/** Yards per repeat of a liquid texture (approximate; the client's scale is not in the DBC files). */
const TEXTURE_TILE = 6

const LIQUID_VERTEX = /* glsl */ `
in float depth;
out float vDepth;
out vec3 vWorld;
out float vDistance;

void main() {
  vDepth = depth;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vec4 mv = viewMatrix * world;
  vDistance = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`

const LIQUID_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uRiverClose;
uniform vec3 uRiverFar;
uniform vec3 uOceanClose;
uniform vec3 uOceanFar;
uniform vec4 uWaterAlpha;
uniform float uKind;
uniform bool uHasFrames;
uniform sampler2DArray uFrames;
uniform float uFrame;
in float vDepth;
in vec3 vWorld;
in float vDistance;
out vec4 outColor;
${LIGHTING_GLSL}

void main() {
  // Small moving ripples for the light to catch.
  vec2 p = vWorld.xz * 0.35;
  vec3 normal = normalize(vec3(
    sin(p.x * 1.7 + uTime * 1.3) * 0.04 + sin(p.y * 2.3 - uTime * 0.9) * 0.03,
    1.0,
    cos(p.y * 1.9 + uTime * 1.1) * 0.04 + cos(p.x * 2.1 - uTime * 0.7) * 0.03));
  vec3 view = normalize(cameraPosition - vWorld);
  // Colour and transparency by depth, from the map's light.
  float deep = clamp(vDepth / 40.0, 0.0, 1.0);
  bool glows = uKind > 1.5;
  vec3 base;
  float baseAlpha = 1.0;
  if (uKind > 2.5) base = vec3(0.35, 0.65, 0.15); // slime
  else if (glows) base = vec3(1.0, 0.42, 0.08); // magma
  else if (uKind > 0.5) {
    base = mix(uOceanClose, uOceanFar, deep);
    baseAlpha = mix(uWaterAlpha.z, uWaterAlpha.w, deep);
  } else {
    base = mix(uRiverClose, uRiverFar, deep);
    baseAlpha = mix(uWaterAlpha.x, uWaterAlpha.y, deep);
  }
  // The liquid's own animated texture, mostly.
  if (uHasFrames) {
    vec4 texel = texture(uFrames, vec3(vWorld.xz / ${TEXTURE_TILE.toFixed(1)}, uFrame));
    // Lava and slime are coloured in their own textures; river and ocean textures are dark,
    // with their alpha as the highlights (the light's water colours stay).
    if (glows) base = texel.rgb * 1.3;
    else base *= 0.8 + texel.a * 0.9;
  }
  vec3 color = glows ? base : base * worldLight(normal);
  float fresnel = pow(1.0 - max(dot(view, normal), 0.0), 4.0);
  float spec = pow(max(dot(reflect(uLightDir, normal), view), 0.0), 60.0);
  color += uDiffuse * spec * 0.6 * uShade;
  float alpha = glows ? 1.0 : clamp(max(baseAlpha, 0.3) + fresnel * 0.35, 0.0, 1.0);
  outColor = vec4(applyFog(color, vDistance), alpha);
}
`

/**
 * One material per liquid type (see LiquidType.dbc). Each gets its animated frames when they
 * arrive; until then it's drawn in the water colours alone.
 */
export class LiquidMaterials {
  private readonly materials = new Map<number, ShaderMaterial>()
  private readonly frames = new Map<string, Promise<{ texture: DataArrayTexture; count: number } | null>>()
  private kinds: Record<number, number> = {}
  private patterns: Record<number, string> = {}

  constructor(
    private readonly uniforms: WorldUniforms,
    private readonly queue: RequestQueue
  ) {}

  /** The liquid types of the client (the same on every map): kind and frame pattern per type id. */
  setTypes(kinds: Record<number, number>, patterns: Record<number, string>): void {
    this.kinds = kinds
    this.patterns = patterns
    for (const [type, material] of this.materials) this.configure(type, material)
  }

  /** The material for a liquid type, made on first use. */
  forType(type: number): ShaderMaterial {
    let material = this.materials.get(type)
    if (!material) {
      material = new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: LIQUID_VERTEX,
        fragmentShader: LIQUID_FRAGMENT,
        uniforms: {
          ...this.uniforms,
          uTime: { value: 0 },
          uKind: { value: 0 },
          uHasFrames: { value: false },
          uFrames: { value: null },
          uFrame: { value: 0 }
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        // A surface is one sheet: without this three.js draws it twice (back, then front) and sets up its shader
        // again each time, every frame.
        forceSinglePass: true
      })
      this.materials.set(type, material)
      this.configure(type, material)
    }
    return material
  }

  /** Moves every liquid to its current frame and time (seconds). */
  update(seconds: number): void {
    for (const material of this.materials.values()) {
      material.uniforms.uTime!.value = seconds
      const count = material.userData.frameCount as number | undefined
      if (count) material.uniforms.uFrame!.value = Math.floor(seconds * FRAME_RATE) % count
    }
  }

  dispose(): void {
    for (const material of this.materials.values()) material.dispose()
    this.materials.clear()
    for (const entry of this.frames.values()) void entry.then((e) => e?.texture.dispose())
    this.frames.clear()
  }

  private configure(type: number, material: ShaderMaterial): void {
    material.uniforms.uKind!.value = this.kinds[type] ?? 0
    const pattern = this.patterns[type]
    if (!pattern) return
    let entry = this.frames.get(pattern)
    if (!entry) {
      entry = this.queue
        .run(
          () => 0,
          () => worldData.liquid(pattern)
        )
        .then((data) => (data ? upload(data) : null))
        .catch(() => null)
      this.frames.set(pattern, entry)
    }
    void entry.then((e) => {
      if (!e) return
      material.uniforms.uFrames!.value = e.texture
      material.uniforms.uHasFrames!.value = true
      material.userData.frameCount = e.count
    })
  }
}

function upload(data: LiquidFrames): { texture: DataArrayTexture; count: number } {
  const texture = new DataArrayTexture(data.rgba, data.size, data.size, data.frames)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return { texture, count: data.frames }
}

/**
 * Liquids as meshes, placed by `matrix` (a tile's origin, or a WMO's placement): one mesh per
 * liquid type, so each takes its own material.
 */
export function createLiquidMeshes(
  liquid: LiquidMesh,
  matrix: Matrix4,
  material: (type: number) => ShaderMaterial
): Mesh[] {
  // Triangles by the liquid type of their first vertex (a triangle never mixes types): how many of each.
  const byType = new Map<number, number>()
  for (let t = 0; t < liquid.indices.length; t += 3) {
    const type = liquid.types[liquid.indices[t]!]!
    byType.set(type, (byType.get(type) ?? 0) + 1)
  }
  const meshes: Mesh[] = []
  // One mesh per type. They share the vertices and each has its own triangles.
  const positions = new Float32Array(liquid.positions)
  const depths = new Float32Array(liquid.depths)
  for (const [type, count] of byType) {
    const indices = new Uint32Array(count * 3)
    let n = 0
    for (let t = 0; t < liquid.indices.length; t += 3) {
      if (liquid.types[liquid.indices[t]!] !== type) continue
      indices[n++] = liquid.indices[t]!
      indices[n++] = liquid.indices[t + 1]!
      indices[n++] = liquid.indices[t + 2]!
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('depth', new BufferAttribute(depths, 1))
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, material(type))
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(matrix)
    mesh.matrixWorldNeedsUpdate = true
    mesh.renderOrder = 1
    meshes.push(mesh)
  }
  return meshes
}

// ── Sky ──────────────────────────────────────────────────────────────

const SKY_VERTEX = /* glsl */ `
out vec3 vDirection;
void main() {
  vDirection = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // always at the far plane
}
`

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uSky[5];
uniform vec3 uFogColor;
in vec3 vDirection;
out vec4 outColor;
void main() {
  float h = normalize(vDirection).y;
  vec3 color;
  if (h < 0.0) color = uFogColor;
  else if (h < 0.05) color = mix(uFogColor, uSky[4], h / 0.05);
  else if (h < 0.15) color = mix(uSky[4], uSky[3], (h - 0.05) / 0.1);
  else if (h < 0.3) color = mix(uSky[3], uSky[2], (h - 0.15) / 0.15);
  else if (h < 0.6) color = mix(uSky[2], uSky[1], (h - 0.3) / 0.3);
  else color = mix(uSky[1], uSky[0], (h - 0.6) / 0.4);
  outColor = vec4(color, 1.0);
}
`

/**
 * A sphere around the camera with the map's sky colours, top to horizon, fog colour below.
 * It's the backdrop: a map's sky model (LightSkybox.dbc) is drawn over it when it has one.
 */
export class Sky {
  readonly mesh: Mesh
  private readonly material: ShaderMaterial

  constructor(fogColor: { value: Color }) {
    this.material = new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: { uSky: { value: [0, 1, 2, 3, 4].map(() => fogColor.value.clone()) }, uFogColor: fogColor },
      side: BackSide,
      depthWrite: false
    })
    this.mesh = new Mesh(new SphereGeometry(100, 32, 16), this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1
  }

  setColors(lighting: MapLighting): void {
    const sky = this.material.uniforms.uSky!.value as Color[]
    lighting.sky.forEach((c, i) => sky[i]?.setRGB(...c))
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
