import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DataArrayTexture,
  DataTexture,
  GLSL3,
  LinearFilter,
  NearestFilter,
  LineSegments,
  Mesh,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  Box3,
  Vector3,
  type WebGLRenderer
} from 'three'
import {
  ALPHA_ATLAS_SIZE,
  CHUNK_SIZE,
  TERRAIN_TEXTURE_SIZE,
  TILE_SIZE,
  UNIT_SIZE,
  buildTerrainIndices,
  type TerrainTile
} from '@shared/world'
import { LIGHTING_GLSL, type WorldUniforms } from './lighting'
import type { RequestQueue } from './queue'
import { detailAt, hasHoles, terrainIndex, terrainUvs, wholeTileIndices, type TerrainDetail } from './terrain-lod'
import { worldData } from './world-data'
import { filterArray } from './texture-arrays'

/**
 * Terrain: every tile is one mesh (256 chunks, one draw call). Its textures live in one
 * texture array shared by all tiles (TerrainTextures), and the chunks' alpha maps and shadows
 * in one 1024 × 1024 atlas per tile. The shader blends up to 4 layers per chunk the way the
 * 3.3.5 client does: each layer drawn over the ones below by its alpha.
 */

/** Layers the shared texture array starts with (it grows when they are all in use). Layer 0 is grey (missing file). */
const LAYERS = 256
/** In a vertex: the chunk has no such layer. */
const NO_LAYER = 65535
const MISSING = 0

interface Slot {
  layer: number
  refs: number
  ready: Promise<void>
  lastUsed: number
}

/** Mip levels of a layer: 256 → 1. */
const LEVELS = Math.log2(TERRAIN_TEXTURE_SIZE) + 1

/**
 * The terrain texture array: one 256 × 256 layer per tileset texture in use, with reference
 * counts. The array is a WebGL texture made here and handed to three.js: layers are uploaded
 * one at a time with their mip levels (made by the worker), because letting three.js rebuild
 * the mipmaps of the whole array whenever a layer changes stalls the GPU. A far view of a map with many textures
 * (Northrend has over 300) needs more layers than it starts with: then the array doubles.
 */
export class TerrainTextures {
  /** What materials bind; three.js uses the WebGL texture below for it. */
  readonly texture = new DataArrayTexture(null, TERRAIN_TEXTURE_SIZE, TERRAIN_TEXTURE_SIZE, LAYERS)
  private readonly gl: WebGL2RenderingContext
  private glTexture: WebGLTexture
  private layers = LAYERS
  private filter = 8
  private readonly slots = new Map<string, Slot>()
  private readonly free: number[] = []

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly queue: RequestQueue
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
    this.glTexture = this.make()
    this.upload(MISSING, null)
    for (let i = LAYERS - 1; i >= 1; i--) this.free.push(i)
  }

  /** A WebGL texture with `layers` empty layers, in place of the one there was. */
  private make(): WebGLTexture {
    const { gl, renderer } = this
    const made = gl.createTexture()!
    const size = TERRAIN_TEXTURE_SIZE
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, made)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, gl.RGBA8, size, size, this.layers)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT)
    filterArray(renderer, made, this.filter)
    // three.js binds this texture for `texture` as long as `texture` is never marked for upload.
    ;(renderer.properties.get(this.texture) as { __webglTexture?: WebGLTexture }).__webglTexture = made
    return made
  }

  /** Twice the layers, with what is in them; false when the graphics card doesn't go that far. */
  private grow(): boolean {
    const { gl, renderer, layers: had, glTexture: old } = this
    if (had * 2 > (gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number)) return false
    this.layers = had * 2
    this.glTexture = this.make()
    const from = gl.createFramebuffer()!
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER, from)
    for (let layer = 0; layer < had; layer++) {
      for (let level = 0; level < LEVELS; level++) {
        const size = TERRAIN_TEXTURE_SIZE >> level
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, old, level, layer)
        gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, 0, 0, size, size)
      }
    }
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(from)
    gl.deleteTexture(old)
    for (let i = this.layers - 1; i >= had; i--) this.free.push(i)
    return true
  }

  /** How sharp the ground stays seen at an angle: anisotropic filtering, 1 (off) to 16. */
  setFilter(level: number): void {
    this.filter = level
    filterArray(this.renderer, this.glTexture, level)
  }

  /** Layers for these files (loading them when needed); resolves once their pixels are in. */
  async acquire(paths: string[], priority: () => number): Promise<number[]> {
    const slots = paths.map((p) => this.slot(p, priority))
    await Promise.all(slots.map((s) => s.ready))
    return slots.map((s) => s.layer)
  }

  release(paths: string[]): void {
    const now = performance.now()
    for (const p of paths) {
      const slot = this.slots.get(p.toLowerCase())
      if (!slot) continue
      slot.refs = Math.max(0, slot.refs - 1)
      slot.lastUsed = now
    }
  }

  dispose(): void {
    this.gl.deleteTexture(this.glTexture)
    this.renderer.properties.remove(this.texture)
    this.slots.clear()
  }

  /** Writes one layer with all its mip levels; null fills it grey. */
  private upload(layer: number, levels: Uint8Array | null): void {
    const gl = this.gl
    this.renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.glTexture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0)
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0)
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0)
    gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0)
    let offset = 0
    for (let level = 0, size = TERRAIN_TEXTURE_SIZE; level < LEVELS; level++, size >>= 1) {
      const bytes = size * size * 4
      const data = levels && levels.length >= offset + bytes ? levels : new Uint8Array(bytes).fill(128)
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        level,
        0,
        0,
        layer,
        size,
        size,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        data,
        data === levels ? offset : 0
      )
      offset += bytes
    }
  }

  private slot(path: string, priority: () => number): Slot {
    const key = path.toLowerCase()
    let slot = this.slots.get(key)
    if (slot) {
      slot.refs++
      return slot
    }
    const layer = this.takeLayer()
    const made: Slot = { layer, refs: 1, lastUsed: 0, ready: Promise.resolve() }
    if (layer !== MISSING) {
      made.ready = this.queue
        .run(priority, () => worldData.texture({ path, maxSize: TERRAIN_TEXTURE_SIZE, square: TERRAIN_TEXTURE_SIZE }))
        .catch(() => null)
        .then((data) => this.upload(layer, data?.rgba ?? null))
    }
    this.slots.set(key, made)
    return made
  }

  /**
   * A free layer, or the least recently used one nothing draws with; more layers when all are in use, and the grey one
   * when there can't be.
   */
  private takeLayer(): number {
    const free = this.free.pop()
    if (free !== undefined) return free
    let oldest: [string, Slot] | null = null
    for (const entry of this.slots) {
      if (entry[1].refs === 0 && entry[1].layer !== MISSING && (!oldest || entry[1].lastUsed < oldest[1].lastUsed))
        oldest = entry
    }
    if (!oldest) return this.grow() ? this.free.pop()! : MISSING
    this.slots.delete(oldest[0])
    return oldest[1].layer
  }
}

const VERTEX = /* glsl */ `
in vec4 mccv;
in vec4 uvs;
in vec4 layers;
out vec2 vDetail;
out vec2 vAlphaUv;
flat out vec4 vLayers;
out vec3 vNormal;
out vec3 vColor;
out float vDistance;
out vec2 vTilePos;
out float vHeight;

void main() {
  vTilePos = position.xz * (1.0 / ${TILE_SIZE});
  vHeight = position.y;
  vDetail = uvs.xy;
  vAlphaUv = uvs.zw;
  vLayers = layers;
  vNormal = normal;
  vColor = mccv.rgb * (255.0 / 127.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDistance = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`

const FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uTextures;
uniform sampler2D uAlpha;
uniform sampler2D uTint;
uniform float uTintOn;
uniform float uGrid;
uniform float uContour;
uniform float uSlope;
in vec2 vTilePos;
in float vHeight;
in vec2 vDetail;
in vec2 vAlphaUv;
flat in vec4 vLayers;
in vec3 vNormal;
in vec3 vColor;
in float vDistance;
out vec4 outColor;
${LIGHTING_GLSL}

vec3 layer(float index) {
  return texture(uTextures, vec3(vDetail, index)).rgb;
}

void main() {
  vec4 alpha = texture(uAlpha, vAlphaUv);
  vec3 color = vLayers.x < ${NO_LAYER}.0 ? layer(vLayers.x) : vec3(0.5);
  if (vLayers.y < ${NO_LAYER}.0) color = mix(color, layer(vLayers.y), alpha.r);
  if (vLayers.z < ${NO_LAYER}.0) color = mix(color, layer(vLayers.z), alpha.g);
  if (vLayers.w < ${NO_LAYER}.0) color = mix(color, layer(vLayers.w), alpha.b);
  color *= vColor;
  color = clamp(color * worldLight(vNormal), 0.0, 1.0);
  // MCSH: Noggit darkens shadowed spots by 85/255.
  color *= 1.0 - alpha.a * (85.0 / 255.0) * uShadow;
  // Edit mode's chunk overlay (area ids): one colour per chunk, laid over the terrain.
  vec4 tint = texture(uTint, vTilePos);
  color = mix(color, tint.rgb, tint.a * uTintOn);
  // Steep ground (the Slopes layer): too steep to walk up (about 50°) is tinted red, fading in over a few degrees.
  if (uSlope > 0.5) {
    float steep = 1.0 - smoothstep(0.62, 0.68, normalize(vNormal).y);
    color = mix(color, vec3(0.78, 0.33, 0.3), steep * 0.5);
  }
  // Height contours (the Contours layer): a soft blue line every uContour yards, every fifth one wider. Each has
  // a dark outline, so it shows on snow as well as on dark ground. Lines too close together to tell apart fade out.
  if (uContour > 0.0) {
    float h = vHeight / uContour;
    float w = max(fwidth(h), 1e-5);
    float d = abs(fract(h - 0.5) - 0.5) / w;
    float h5 = h / 5.0;
    float w5 = max(fwidth(h5), 1e-5);
    float d5 = abs(fract(h5 - 0.5) - 0.5) / w5;
    float fade = 1.0 - smoothstep(0.12, 0.35, w);
    float fade5 = 1.0 - smoothstep(0.12, 0.35, w5);
    color = mix(color, vec3(0.0), (1.0 - smoothstep(1.0, 2.2, d)) * 0.4 * fade);
    color = mix(color, vec3(0.5, 0.72, 0.88), (1.0 - smoothstep(0.4, 1.2, d)) * 0.85 * fade);
    color = mix(color, vec3(0.0), (1.0 - smoothstep(1.8, 3.2, d5)) * 0.5 * fade5);
    color = mix(color, vec3(0.5, 0.72, 0.88), (1.0 - smoothstep(1.0, 2.0, d5)) * fade5);
  }
  // The grid: chunk edges green, tile (ADT) edges wider and a brighter green (a few pixels wide at any distance), with
  // a dark outline like the contours'. Chunk edges fade out where they are too close together to tell apart.
  if (uGrid > 0.5) {
    vec2 c = vTilePos * 16.0;
    vec2 wc = max(fwidth(c), vec2(1e-5));
    vec2 dc = abs(fract(c - 0.5) - 0.5) / wc;
    float chunk = min(dc.x, dc.y);
    float fade = 1.0 - smoothstep(0.12, 0.35, max(wc.x, wc.y));
    vec2 dt = abs(fract(vTilePos - 0.5) - 0.5) / max(fwidth(vTilePos), vec2(1e-5));
    float tile = min(dt.x, dt.y);
    color = mix(color, vec3(0.0), (1.0 - smoothstep(1.2, 2.6, chunk)) * 0.45 * fade);
    color = mix(color, vec3(0.42, 0.72, 0.46), (1.0 - smoothstep(0.6, 1.5, chunk)) * 0.9 * fade);
    color = mix(color, vec3(0.0), (1.0 - smoothstep(2.4, 4.0, tile)) * 0.5);
    color = mix(color, vec3(0.62, 0.95, 0.62), 1.0 - smoothstep(1.6, 2.6, tile));
  }
  outColor = vec4(applyFog(color, vDistance), 1.0);
}
`

/**
 * The wireframe layer's lines: soft yellow and half see-through, so the textures show under them, and fading out with
 * distance (far away the triangles are a few pixels wide and the lines would only cover the ground).
 */
const WIRE_MATERIAL = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  vertexShader: /* glsl */ `
varying float vDistance;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDistance = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
  fragmentShader: /* glsl */ `
varying float vDistance;
void main() {
  float near = 1.0 - smoothstep(150.0, 500.0, vDistance);
  if (near <= 0.0) discard;
  gl_FragColor = vec4(0.88, 0.8, 0.48, 0.5 * near);
}`
})

/** Each edge of a triangle list once (pairs of vertex indices), for the wireframe layer. */
function edgeIndices(triangles: ArrayLike<number>): Uint32Array {
  const seen = new Set<number>()
  const out: number[] = []
  const add = (a: number, b: number): void => {
    const key = a < b ? a * 65536 + b : b * 65536 + a
    if (seen.has(key)) return
    seen.add(key)
    out.push(a, b)
  }
  for (let i = 0; i + 2 < triangles.length; i += 3) {
    const a = triangles[i]!
    const b = triangles[i + 1]!
    const c = triangles[i + 2]!
    add(a, b)
    add(b, c)
    add(c, a)
  }
  return Uint32Array.from(out)
}

/** The terrain shader with a tile's textures (none: only to have it compiled early). */
export function createTerrainMaterial(
  uniforms: WorldUniforms,
  textures: DataArrayTexture | null = null,
  alpha: DataTexture | null = null,
  tint: DataTexture | null = null
): ShaderMaterial {
  return new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      ...uniforms,
      uTextures: { value: textures },
      uAlpha: { value: alpha },
      uTint: { value: tint },
      uTintOn: { value: 0 }
    }
  })
}

/** One tile on screen. */
export class TerrainMesh {
  readonly mesh: Mesh
  private readonly alpha: DataTexture
  private readonly tint: DataTexture
  private readonly material: ShaderMaterial
  /** Texture array layer per tile texture (tile.textures index). */
  private readonly layerOf: number[]
  /** Called when a texture added by painting has loaded, so the view draws it. */
  onTexture: (() => void) | null = null

  constructor(
    readonly tile: TerrainTile,
    layerOf: number[],
    private readonly textures: TerrainTextures,
    uniforms: WorldUniforms
  ) {
    this.layerOf = layerOf.slice()
    // The reader left the tile's texture indices in the vertices, or nothing; they become texture array layers.
    if (!tile.layers.length) tile.layers = new Uint16Array((tile.positions.length / 3) * 4)
    this.setLayers(Array.from({ length: 256 }, (_, i) => i))
    const layers = tile.layers
    // The same for every tile: one copy is kept, in memory and on the GPU.
    const uvs = terrainUvs()
    tile.uvs = uvs.array as Float32Array
    if (!hasHoles(tile.holes)) tile.indices = wholeTileIndices()
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(tile.positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(tile.normals, 3, true))
    geometry.setAttribute('mccv', new BufferAttribute(tile.colors, 4, true))
    geometry.setAttribute('uvs', uvs)
    geometry.setAttribute('layers', new BufferAttribute(layers, 4))
    geometry.setIndex(terrainIndex(tile.holes, 0))
    const center = new Vector3(TILE_SIZE / 2, (tile.minHeight + tile.maxHeight) / 2, TILE_SIZE / 2)
    geometry.boundingBox = new Box3(
      new Vector3(0, tile.minHeight, 0),
      new Vector3(TILE_SIZE, tile.maxHeight, TILE_SIZE)
    )
    geometry.boundingSphere = new Sphere(center, geometry.boundingBox.getSize(new Vector3()).length() / 2)

    this.alpha = new DataTexture(tile.alpha, ALPHA_ATLAS_SIZE, ALPHA_ATLAS_SIZE, RGBAFormat)
    this.alpha.wrapS = this.alpha.wrapT = ClampToEdgeWrapping
    this.alpha.minFilter = LinearFilter
    this.alpha.magFilter = LinearFilter
    this.alpha.generateMipmaps = false
    this.alpha.needsUpdate = true

    // One texel per cell (8 × 8 a chunk): the colour laid over it, alpha 0 = none.
    this.tint = new DataTexture(new Uint8Array(128 * 128 * 4), 128, 128, RGBAFormat)
    this.tint.wrapS = this.tint.wrapT = ClampToEdgeWrapping
    this.tint.minFilter = this.tint.magFilter = NearestFilter
    this.tint.generateMipmaps = false
    this.tint.needsUpdate = true

    const material = (this.material = createTerrainMaterial(uniforms, textures.texture, this.alpha, this.tint))
    this.mesh = new Mesh(geometry, material)
    this.mesh.position.set(tile.origin[0], 0, tile.origin[2])
    this.mesh.matrixAutoUpdate = false
    this.mesh.updateMatrix()
    this.mesh.name = `tile ${tile.x}_${tile.y}`
  }

  /** The detail it's drawn with (see terrain-lod.ts), and the triangles of each it was drawn with so far. */
  private detail: TerrainDetail = 0
  private readonly indices: (BufferAttribute | undefined)[] = []

  /** Draws the tile with the detail for its distance from the camera; true when that changed. */
  setDistance(distance: number): boolean {
    const detail = detailAt(distance, this.detail)
    if (detail === this.detail) return false
    this.indices[this.detail] = this.mesh.geometry.index!
    this.detail = detail
    this.mesh.geometry.setIndex((this.indices[detail] ??= terrainIndex(this.tile.holes, detail)))
    return true
  }

  /** The triangles' edges over the textured tile (the view's wireframe layer), made the first time. */
  private wire: LineSegments | null = null

  /** Draws the tile's triangles' edges over it (the view's wireframe layer); the textures stay. */
  setWireframe(on: boolean): void {
    if (on && !this.wire) {
      const geometry = new BufferGeometry()
      // The tile's own positions: the lines follow the ground as it is sculpted.
      geometry.setAttribute('position', this.mesh.geometry.attributes.position!)
      geometry.setIndex(new BufferAttribute(edgeIndices(this.tile.indices), 1))
      geometry.boundingBox = this.mesh.geometry.boundingBox
      geometry.boundingSphere = this.mesh.geometry.boundingSphere
      this.wire = new LineSegments(geometry, WIRE_MATERIAL)
      this.wire.matrixAutoUpdate = false
      // The tile's mesh doesn't move, so its children's world matrices are only worked out when asked.
      this.wire.matrixWorldNeedsUpdate = true
      this.wire.renderOrder = 1
      this.wire.raycast = () => {}
      this.mesh.add(this.wire)
    }
    if (this.wire) this.wire.visible = on
    // The ground is pushed back a little so the lines on it aren't hidden by it.
    this.material.polygonOffset = on
    this.material.polygonOffsetFactor = 1
    this.material.polygonOffsetUnits = 1
  }

  /** The wireframe follows the tile's triangles again (holes changed). */
  private refreshWire(): void {
    this.wire?.geometry.setIndex(new BufferAttribute(edgeIndices(this.tile.indices), 1))
  }

  /**
   * The tile's heights or normals changed (edit mode): sends them to the GPU and fits the bounds to them.
   * `tile.positions` and `tile.normals` are the arrays the geometry draws from.
   */
  refresh(): void {
    const geometry = this.mesh.geometry
    ;(geometry.attributes.position as BufferAttribute).needsUpdate = true
    ;(geometry.attributes.normal as BufferAttribute).needsUpdate = true
    const { minHeight, maxHeight } = this.tile
    const box = geometry.boundingBox!
    box.min.y = minHeight
    box.max.y = maxHeight
    geometry.boundingSphere!.center.y = (minHeight + maxHeight) / 2
    geometry.boundingSphere!.radius = box.getSize(new Vector3()).length() / 2
  }

  /** Every chunk's layers on its vertices (the texture array layer of each of the 4 textures), for these chunks. */
  private setLayers(chunks: Iterable<number>): void {
    const { layers, chunkLayers } = this.tile
    for (const chunk of chunks) {
      for (let l = 0; l < 4; l++) {
        const t = chunkLayers[chunk * 4 + l]!
        const layer = t === 255 ? NO_LAYER : (this.layerOf[t] ?? MISSING)
        for (let v = chunk * 145; v < chunk * 145 + 145; v++) layers[v * 4 + l] = layer
      }
    }
  }

  /**
   * The index of a texture in the tile's list; one the tile doesn't have yet is added (and loaded: the chunks
   * showing it use the grey layer until it has).
   */
  addTexture(path: string): number {
    const textures = this.tile.textures
    const found = textures.findIndex((t) => t.toLowerCase() === path.toLowerCase())
    if (found >= 0) return found
    const index = textures.push(path) - 1
    this.layerOf[index] = MISSING
    void this.textures
      .acquire([path], () => 0)
      .then(([layer]) => {
        this.layerOf[index] = layer ?? MISSING
        this.setLayers(Array.from({ length: 256 }, (_, i) => i))
        ;(this.mesh.geometry.attributes.layers as BufferAttribute).needsUpdate = true
        this.onTexture?.()
      })
    return index
  }

  /** Painting changed these chunks' layers or alpha maps (all of them when none are named): sends them to the GPU. */
  refreshPaint(chunks?: Iterable<number>): void {
    this.setLayers(chunks ?? Array.from({ length: 256 }, (_, i) => i))
    ;(this.mesh.geometry.attributes.layers as BufferAttribute).needsUpdate = true
    this.alpha.needsUpdate = true
  }

  /** The tile's vertex colours changed (edit mode's shading brush): sends them to the GPU. */
  refreshColors(): void {
    ;(this.mesh.geometry.attributes.mccv as BufferAttribute).needsUpdate = true
  }

  /** The tile's holes changed (edit mode): the triangles are made again without the cells in a hole. */
  refreshHoles(): void {
    this.tile.indices = buildTerrainIndices(this.tile.holes)
    this.indices.length = 0
    this.mesh.geometry.setIndex(terrainIndex(this.tile.holes, this.detail))
    this.refreshWire()
  }

  /**
   * Lays a colour over each chunk (colorOf: chunk index → [r, g, b] 0–255, or null for none), or takes it off
   * (colorOf null). Used by edit mode to show the area ids.
   */
  setTint(colorOf: ((chunk: number) => [number, number, number] | null) | null): void {
    if (colorOf) {
      let of = -1
      let color: [number, number, number, number] | null = null
      this.setCellTint((chunk) => {
        if (chunk !== of) {
          of = chunk
          const c = colorOf(chunk)
          color = c && [c[0], c[1], c[2], 150]
        }
        return color
      })
    } else this.material.uniforms.uTintOn!.value = 0
  }

  /** Lays a colour (RGBA 0–255) over each of the chunks' 8 × 8 cells (cell: row * 8 + column); null: none. */
  setCellTint(colorOf: (chunk: number, cell: number) => [number, number, number, number] | null): void {
    const data = this.tint.image.data as Uint8Array
    for (let chunk = 0; chunk < 256; chunk++)
      for (let cell = 0; cell < 64; cell++) {
        const at = (((chunk >> 4) * 8 + (cell >> 3)) * 128 + (chunk & 15) * 8 + (cell & 7)) * 4
        const c = colorOf(chunk, cell)
        for (let k = 0; k < 4; k++) data[at + k] = c ? c[k]! : 0
      }
    this.tint.needsUpdate = true
    this.material.uniforms.uTintOn!.value = 1
  }

  /** Ground height at a render position inside this tile, or null outside it. */
  heightAt(x: number, z: number): number | null {
    return terrainHeight(this.tile, x, z)
  }

  dispose(): void {
    // What it shares with the other tiles stays on the GPU.
    this.mesh.geometry.setIndex(null)
    this.mesh.geometry.deleteAttribute('uvs')
    this.mesh.geometry.dispose()
    // The wire shares the tile's positions, so only its index is its own.
    this.wire?.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
    this.alpha.dispose()
    this.tint.dispose()
  }
}

/**
 * Height of a tile's terrain at a render position (null outside the tile): the chunk's cell
 * is split into 4 triangles around its centre vertex, as drawn.
 */
export function terrainHeight(tile: TerrainTile, x: number, z: number): number | null {
  const lx = x - tile.origin[0]
  const lz = z - tile.origin[2]
  if (lx < 0 || lz < 0 || lx > TILE_SIZE || lz > TILE_SIZE) return null
  const cx = Math.min(15, Math.floor(lx / CHUNK_SIZE))
  const cz = Math.min(15, Math.floor(lz / CHUNK_SIZE))
  const ux = (lx - cx * CHUNK_SIZE) / UNIT_SIZE
  const uz = (lz - cz * CHUNK_SIZE) / UNIT_SIZE
  const col = Math.min(7, Math.floor(ux))
  const row = Math.min(7, Math.floor(uz))
  const fx = ux - col
  const fz = uz - row
  const h = tile.heights
  const base = (cz * 16 + cx) * 145
  const tl = h[base + row * 17 + col]!
  const tr = h[base + row * 17 + col + 1]!
  const bl = h[base + (row + 1) * 17 + col]!
  const br = h[base + (row + 1) * 17 + col + 1]!
  const m = h[base + row * 17 + 9 + col]!
  // Which of the 4 triangles (top, right, bottom, left) around the centre holds the point.
  const dx = fx - 0.5
  const dz = fz - 0.5
  let a: number, b: number, ax: number, az: number, bx: number, bz: number
  if (Math.abs(dz) >= Math.abs(dx)) {
    if (dz < 0) [a, ax, az, b, bx, bz] = [tl, 0, 0, tr, 1, 0]
    else [a, ax, az, b, bx, bz] = [bl, 0, 1, br, 1, 1]
  } else if (dx > 0) [a, ax, az, b, bx, bz] = [tr, 1, 0, br, 1, 1]
  else [a, ax, az, b, bx, bz] = [tl, 0, 0, bl, 0, 1]
  // Barycentric weights in the triangle (centre, a, b).
  const v0x = ax - 0.5
  const v0z = az - 0.5
  const v1x = bx - 0.5
  const v1z = bz - 0.5
  const det = v0x * v1z - v1x * v0z
  if (Math.abs(det) < 1e-9) return m
  const wa = (dx * v1z - v1x * dz) / det
  const wb = (v0x * dz - dx * v0z) / det
  return m + (a - m) * wa + (b - m) * wb
}
