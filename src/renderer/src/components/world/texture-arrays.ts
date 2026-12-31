import { DataArrayTexture, type WebGLRenderer } from 'three'
import type { RequestQueue } from './queue'
import { worldData } from './world-data'

/**
 * Model textures (M2 and WMO) as layers of texture arrays, so that the parts of a model that
 * use different textures can be drawn together: the shader picks the layer per vertex. Each
 * texture is square, 64 to 512 (see WorldTextureRequest.squareFit), and goes into a page of
 * its size: a WebGL texture array made here and handed to three.js (as the terrain's is),
 * filled a layer at a time with the mip levels the main process made. A page that's full gets
 * a sibling; layers are shared by every model using the texture and freed with the last one.
 */

/** Layers per page, by layer size (with mips: 11, 22, 45 and 45 MB a page). */
const PAGE_LAYERS: Record<number, number> = { 64: 512, 128: 256, 256: 128, 512: 32 }

/** Sets the anisotropic filtering of a texture array made here (1: off), as far as the graphics card goes. */
export function filterArray(renderer: WebGLRenderer, texture: WebGLTexture, level: number): void {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  if (!aniso) return
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, texture)
  const most = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number
  gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(level, most))
}

export class TexturePage {
  /** What materials bind; three.js uses the WebGL texture below for it. */
  readonly texture: DataArrayTexture
  readonly glTexture: WebGLTexture
  readonly free: number[] = []
  readonly levels: number

  constructor(
    private readonly gl: WebGL2RenderingContext,
    renderer: WebGLRenderer,
    readonly id: number,
    readonly size: number,
    readonly layers: number,
    filter: number
  ) {
    this.texture = new DataArrayTexture(null, size, size, layers)
    this.levels = Math.log2(size) + 1
    this.glTexture = gl.createTexture()!
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.glTexture)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, this.levels, gl.RGBA8, size, size, layers)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    // Repeat; the shader clamps the coordinates of textures that clamp.
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT)
    filterArray(renderer, this.glTexture, filter)
    // three.js binds this texture for `texture` as long as `texture` is never marked for upload.
    ;(renderer.properties.get(this.texture) as { __webglTexture?: WebGLTexture }).__webglTexture = this.glTexture
    for (let i = layers - 1; i >= 0; i--) this.free.push(i)
  }

  /** Writes one layer: `levels` holds every mip level, largest first. */
  upload(renderer: WebGLRenderer, layer: number, levels: Uint8Array): void {
    const gl = this.gl
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.glTexture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0)
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0)
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0)
    gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0)
    let offset = 0
    for (let level = 0, size = this.size; level < this.levels; level++, size >>= 1) {
      const bytes = size * size * 4
      if (levels.length < offset + bytes) break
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
        levels,
        offset
      )
      offset += bytes
    }
  }

  dispose(renderer: WebGLRenderer): void {
    this.gl.deleteTexture(this.glTexture)
    renderer.properties.remove(this.texture)
  }
}

/** Where a texture is: its page and layer. */
export interface TextureSlot {
  page: TexturePage
  layer: number
}

interface Entry {
  slot: Promise<TextureSlot | null>
  refs: number
}

export class ModelTextureArrays {
  private readonly gl: WebGL2RenderingContext
  private readonly pages: TexturePage[] = []
  private readonly entries = new Map<string, Entry>()

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly queue: RequestQueue,
    private readonly maxSize = 512
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
  }

  /** Anisotropic filtering of the model textures. */
  private filter = 4

  setFilter(level: number): void {
    this.filter = level
    for (const p of this.pages) filterArray(this.renderer, p.glTexture, level)
  }

  /** The texture's layer (loading it the first time); null when it can't be read. */
  acquire(path: string, priority: () => number): Promise<TextureSlot | null> {
    const key = path.toLowerCase()
    let entry = this.entries.get(key)
    if (!entry) {
      entry = {
        refs: 0,
        slot: this.queue
          .run(priority, () => worldData.texture({ path, maxSize: this.maxSize, squareFit: true }))
          .then((data) => {
            if (!data || !this.entries.has(key)) return null
            const page = this.pageFor(data.width)
            const layer = page.free.pop()!
            page.upload(this.renderer, layer, data.rgba)
            return { page, layer }
          })
          .catch(() => null)
      }
      this.entries.set(key, entry)
    }
    entry.refs++
    return entry.slot
  }

  release(path: string): void {
    const key = path.toLowerCase()
    const entry = this.entries.get(key)
    if (!entry || --entry.refs > 0) return
    this.entries.delete(key)
    void entry.slot.then((slot) => slot?.page.free.push(slot.layer))
  }

  dispose(): void {
    for (const p of this.pages) p.dispose(this.renderer)
    this.pages.length = 0
    this.entries.clear()
  }

  /** A page of this layer size with a free layer (a new one when all are full). */
  private pageFor(size: number): TexturePage {
    const found = this.pages.find((p) => p.size === size && p.free.length)
    if (found) return found
    const page = new TexturePage(this.gl, this.renderer, this.pages.length, size, PAGE_LAYERS[size] ?? 32, this.filter)
    this.pages.push(page)
    return page
  }
}
