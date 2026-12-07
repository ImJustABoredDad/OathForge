import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DataArrayTexture,
  DataTexture,
  GLSL3,
  LinearFilter,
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
  type TerrainTile
} from '@shared/world'
import { LIGHTING_GLSL, type WorldUniforms } from './lighting'
import type { RequestQueue } from './queue'

/**
 * Terrain: every tile is one mesh (256 chunks, one draw call). Its textures live in one
 * texture array shared by all tiles (TerrainTextures), and the chunks' alpha maps and shadows
 * in one 1024 × 1024 atlas per tile. The shader blends up to 4 layers per chunk the way the
 * 3.3.5 client does: each layer drawn over the ones below by its alpha.
 */

/** Layers in the shared texture array; 255 in a vertex means "no layer". Layer 0 is grey (missing file). */
const LAYERS = 255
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
 * the mipmaps of the whole array whenever a layer changes stalls the GPU.
 */
export class TerrainTextures {
  /** What materials bind; three.js uses the WebGL texture below for it. */
  readonly texture = new DataArrayTexture(null, TERRAIN_TEXTURE_SIZE, TERRAIN_TEXTURE_SIZE, LAYERS)
  private readonly gl: WebGL2RenderingContext
  private readonly glTexture: WebGLTexture
  private readonly slots = new Map<string, Slot>()
  private readonly free: number[] = []

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly queue: RequestQueue
  ) {
    const gl = (this.gl = renderer.getContext() as WebGL2RenderingContext)
    this.glTexture = gl.createTexture()!
    const size = TERRAIN_TEXTURE_SIZE
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.glTexture)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, gl.RGBA8, size, size, LAYERS)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT)
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    // three.js binds this texture for `texture` as long as `texture` is never marked for upload.
    ;(renderer.properties.get(this.texture) as { __webglTexture?: WebGLTexture }).__webglTexture = this.glTexture
    this.upload(MISSING, null)
    for (let i = LAYERS - 1; i >= 1; i--) this.free.push(i)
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
        .run(priority, () =>
          window.api.world.texture({ path, maxSize: TERRAIN_TEXTURE_SIZE, square: TERRAIN_TEXTURE_SIZE })
        )
        .catch(() => null)
        .then((data) => this.upload(layer, data?.rgba ?? null))
    }
    this.slots.set(key, made)
    return made
  }

  /** A free layer, or the least recently used one nothing draws with; the grey layer when all are in use. */
  private takeLayer(): number {
    const free = this.free.pop()
    if (free !== undefined) return free
    let oldest: [string, Slot] | null = null
    for (const entry of this.slots) {
      if (entry[1].refs === 0 && entry[1].layer !== MISSING && (!oldest || entry[1].lastUsed < oldest[1].lastUsed))
        oldest = entry
    }
    if (!oldest) return MISSING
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

void main() {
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
  vec3 color = vLayers.x < 255.0 ? layer(vLayers.x) : vec3(0.5);
  if (vLayers.y < 255.0) color = mix(color, layer(vLayers.y), alpha.r);
  if (vLayers.z < 255.0) color = mix(color, layer(vLayers.z), alpha.g);
  if (vLayers.w < 255.0) color = mix(color, layer(vLayers.w), alpha.b);
  color *= vColor;
  color = clamp(color * worldLight(vNormal), 0.0, 1.0);
  // MCSH: Noggit darkens shadowed spots by 85/255.
  color *= 1.0 - alpha.a * (85.0 / 255.0) * uShadow;
  outColor = vec4(applyFog(color, vDistance), 1.0);
}
`

/** One tile on screen. */
export class TerrainMesh {
  readonly mesh: Mesh
  private readonly alpha: DataTexture

  constructor(
    readonly tile: TerrainTile,
    /** Texture array layer per tile texture (tile.textures index). */
    layerOf: number[],
    textures: TerrainTextures,
    uniforms: WorldUniforms
  ) {
    // Vertices name the tile's textures; turn that into texture array layers.
    const layers = tile.layers
    for (let i = 0; i < layers.length; i++) {
      const t = layers[i]!
      layers[i] = t === 255 ? 255 : (layerOf[t] ?? MISSING)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(tile.positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(tile.normals, 3, true))
    geometry.setAttribute('mccv', new BufferAttribute(tile.colors, 4, true))
    geometry.setAttribute('uvs', new BufferAttribute(tile.uvs, 4))
    geometry.setAttribute('layers', new BufferAttribute(layers, 4))
    geometry.setIndex(new BufferAttribute(tile.indices, 1))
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

    const material = new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...uniforms, uTextures: { value: textures.texture }, uAlpha: { value: this.alpha } }
    })
    this.mesh = new Mesh(geometry, material)
    this.mesh.position.set(tile.origin[0], 0, tile.origin[2])
    this.mesh.matrixAutoUpdate = false
    this.mesh.updateMatrix()
    this.mesh.name = `tile ${tile.x}_${tile.y}`
  }

  /** Ground height at a render position inside this tile, or null outside it. */
  heightAt(x: number, z: number): number | null {
    return terrainHeight(this.tile, x, z)
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
    this.alpha.dispose()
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
