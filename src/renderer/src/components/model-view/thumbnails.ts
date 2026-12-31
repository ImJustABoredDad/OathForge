import type { SceneResult } from '@shared/model'
import { ModelViewer } from './viewer'
import { h } from '../../lib/dom'

/** 'file': a model or WMO by its path in the client's archives (edit mode's object list); 'sky': a sky dome by its path, from inside. */
export type ThumbKind = 'creature' | 'gameobject' | 'item' | 'wmo' | 'file' | 'sky'
type Kind = ThumbKind

interface Job {
  key: string
  kind: Kind
  displayId: number | string
  /** Still worth drawing (the tile is on screen); skipped otherwise. */
  wanted: () => boolean
  /** undefined: skipped (off screen), asked again later. */
  resolve: (url: string | null | undefined) => void
}

let shared: Thumbnails | null = null

/** The one hidden viewer lists and pickers share, so a picture is only drawn once. */
export function sharedThumbnails(): Thumbnails {
  shared ??= new Thumbnails()
  return shared
}

/**
 * Model thumbnails (the map's entity tray, the display pickers): one hidden viewer draws each display in turn (the
 * newest request first, so what's on screen comes first) and the images are kept by display.
 * Uses the same scenes as the creature and game object previews.
 */
export class Thumbnails {
  private viewer: ModelViewer | null = null
  private readonly host = h('div', { class: 'map-thumb-host' })
  private readonly cache = new Map<string, string | null>()
  private readonly pending = new Map<string, Promise<string | null | undefined>>()
  private readonly queue: Job[] = []
  private running = false
  private disposed = false

  /** The cached image, if it's been drawn (null: drawn, but there's no model). */
  cached(kind: Kind, displayId: number | string): string | null | undefined {
    return this.cache.get(`${kind}:${String(displayId).toLowerCase()}`)
  }

  get(kind: Kind, displayId: number | string, wanted: () => boolean): Promise<string | null | undefined> {
    const key = `${kind}:${String(displayId).toLowerCase()}`
    if (this.cache.has(key)) return Promise.resolve(this.cache.get(key)!)
    const waiting = this.pending.get(key)
    if (waiting) return waiting
    const promise = new Promise<string | null | undefined>((resolve) => {
      this.queue.push({ key, kind, displayId, wanted, resolve })
    })
    this.pending.set(key, promise)
    void this.run()
    return promise
  }

  dispose(): void {
    this.disposed = true
    this.queue.length = 0
    this.viewer?.dispose()
    this.viewer = null
    this.host.remove()
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length && !this.disposed) {
        const job = this.queue.pop()!
        if (!job.wanted()) {
          // Asked again when the tile comes back on screen.
          this.pending.delete(job.key)
          job.resolve(undefined)
          continue
        }
        const url = await this.draw(job.kind, job.displayId)
        if (this.disposed) return
        this.cache.set(job.key, url)
        this.pending.delete(job.key)
        job.resolve(url)
      }
    } finally {
      this.running = false
      // The viewer stops drawing once it's out of the page.
      this.host.remove()
    }
  }

  private async draw(kind: Kind, displayId: number | string): Promise<string | null> {
    try {
      const result: SceneResult =
        kind === 'file' || kind === 'sky'
          ? await window.api.client.fileScene(String(displayId))
          : kind === 'creature'
            ? await window.api.client.creatureScene(Number(displayId), [])
            : await window.api.displays.scene(kind, Number(displayId), { race: 1, gender: 0 })
      if ('unavailable' in result || this.disposed) return null
      this.host.classList.toggle('wide', kind === 'sky')
      if (!this.host.isConnected) document.body.append(this.host)
      if (!this.viewer) {
        this.viewer = new ModelViewer()
        this.viewer.zoomOut = 1.05
        this.host.append(this.viewer.el)
      }
      await this.viewer.show(result)
      if (kind === 'sky') this.viewer.lookAround()
      return await this.viewer.thumbnail()
    } catch {
      return null
    }
  }
}
