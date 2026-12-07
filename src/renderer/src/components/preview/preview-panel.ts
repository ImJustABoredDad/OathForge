import { faArrowsRotate, faCrosshairs, faCube, faSpinner } from '@fortawesome/free-solid-svg-icons'
import type { ModelScene, SceneResult } from '@shared/model'
import type { ModelViewSettings } from '@shared/settings'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { ModelViewer } from '../model-view/viewer'

/** The panel right of a record editor: a 3D view of the record with its tooltip under it. */
export interface RecordPreview<R> {
  el: HTMLElement
  /** The record as edited (null: nothing open). Called after every change; work is debounced. */
  show(record: R | null): void
  dispose(): void
}

let settingsCache: Promise<ModelViewSettings> | null = null

export function modelViewSettings(): Promise<ModelViewSettings> {
  settingsCache ??= window.api.settings.get().then((s) => s.modelView)
  return settingsCache
}

export async function saveModelViewSettings(patch: Partial<ModelViewSettings>): Promise<void> {
  const next = { ...(await modelViewSettings()), ...patch }
  settingsCache = Promise.resolve(next)
  await window.api.settings.update('modelView', next).catch(() => {})
}

/**
 * 3D view on top, tooltip under it, with an animation picker, auto-rotate and camera
 * reset. Pages put their own controls in `extraControls` and call setTooltip / setScene.
 */
export class PreviewPanel {
  readonly el: HTMLElement
  readonly extraControls = h('span', { class: 'preview-extra' })
  private readonly tooltipSlot = h('div', { class: 'preview-tooltip' })
  private readonly viewSlot = h('div', { class: 'preview-view' })
  private readonly message = h('div', { class: 'preview-message' })
  private readonly notes = h('ul', { class: 'preview-notes' })
  private readonly animationSelect = h('select', { class: 'preview-anim', title: 'Animation' })
  private readonly rotateBtn = h('button', { class: 'btn small ghost', title: 'Turn slowly' }, fa(faArrowsRotate))
  private readonly resetBtn = h('button', { class: 'btn small ghost', title: 'Reset the camera' }, fa(faCrosshairs))
  private viewer: ModelViewer | null = null
  private sceneKey: string | null = null
  private sceneVersion = 0
  private tooltipVersion = 0
  private rotate = false

  /** `zoomOut`: how much further out the camera starts than a snug fit (1). */
  constructor(private readonly options: { zoomOut?: number } = {}) {
    this.el = h(
      'aside',
      { class: 'preview-pane' },
      h(
        'div',
        { class: 'preview-model' },
        h(
          'div',
          { class: 'preview-toolbar' },
          fa(faCube),
          this.animationSelect,
          this.extraControls,
          h('span', { class: 'spacer' }),
          this.rotateBtn,
          this.resetBtn
        ),
        this.viewSlot,
        this.notes
      ),
      this.tooltipSlot
    )
    this.viewSlot.append(this.message)
    this.animationSelect.addEventListener('change', () => {
      void this.viewer?.playAnimation(Number(this.animationSelect.value))
    })
    this.rotateBtn.addEventListener('click', () => {
      this.setRotate(!this.rotate)
      void saveModelViewSettings({ rotate: this.rotate })
    })
    this.resetBtn.addEventListener('click', () => this.viewer?.resetCamera())
    void modelViewSettings().then((s) => this.setRotate(s.rotate))
    this.setMessage('Nothing to show.')
  }

  async setTooltip(build: () => Promise<HTMLElement | null>): Promise<void> {
    const version = ++this.tooltipVersion
    try {
      const el = await build()
      if (version === this.tooltipVersion) {
        this.tooltipSlot.replaceChildren(el ?? '')
        this.tooltipSlot.scrollTop = 0
      }
    } catch (err) {
      if (version === this.tooltipVersion) {
        this.tooltipSlot.replaceChildren(h('div', { class: 'preview-message' }, errorMessage(err)))
      }
    }
  }

  /** Loads a scene unless `key` is the one shown. A null key clears the view with `emptyMessage`. */
  async setScene(
    key: string | null,
    load: () => Promise<SceneResult>,
    emptyMessage = 'Nothing to show.'
  ): Promise<void> {
    if (key === this.sceneKey) return
    this.sceneKey = key
    const version = ++this.sceneVersion
    if (key === null) {
      this.viewer?.clear()
      this.setMessage(emptyMessage)
      this.setNotes([])
      this.fillAnimations()
      return
    }
    this.setMessage(fa(faSpinner, 'fa-spin'), 'Loading model…')
    try {
      const result = await load()
      if (version !== this.sceneVersion) return
      if ('unavailable' in result) {
        this.viewer?.clear()
        this.setMessage(result.unavailable)
        this.setNotes([])
        this.fillAnimations()
        return
      }
      await this.showScene(result)
      if (version !== this.sceneVersion) return
      this.setMessage()
      this.setNotes(result.notes)
    } catch (err) {
      if (version !== this.sceneVersion) return
      this.viewer?.clear()
      this.setMessage(errorMessage(err))
      this.setNotes([])
      this.fillAnimations()
    }
  }

  /** Forces the next setScene to reload (e.g. after the client folder changed). */
  invalidate(): void {
    this.sceneKey = null
  }

  dispose(): void {
    this.sceneVersion++
    this.tooltipVersion++
    this.viewer?.dispose()
    this.viewer = null
  }

  private async showScene(scene: ModelScene): Promise<void> {
    if (!this.viewer) {
      this.viewer = new ModelViewer()
      this.viewer.zoomOut = this.options.zoomOut ?? 1
      this.viewer.autoRotate = this.rotate
      this.viewSlot.prepend(this.viewer.el)
    }
    await this.viewer.show(scene)
    this.fillAnimations()
  }

  private fillAnimations(): void {
    const sequences = this.viewer?.sequences() ?? []
    const counts = new Map<number, number>()
    this.animationSelect.replaceChildren(
      ...sequences.map((s, i) => {
        const n = (counts.get(s.id) ?? 0) + 1
        counts.set(s.id, n)
        return h('option', { value: String(i) }, n > 1 ? `${s.name} (${n})` : s.name)
      })
    )
    const stand = sequences.findIndex((s) => s.id === 0)
    this.animationSelect.value = String(stand >= 0 ? stand : 0)
    this.animationSelect.disabled = sequences.length < 2
  }

  private setRotate(on: boolean): void {
    this.rotate = on
    this.rotateBtn.classList.toggle('active', on)
    if (this.viewer) this.viewer.autoRotate = on
  }

  private setMessage(...content: (Node | string)[]): void {
    this.message.replaceChildren(...content)
    this.message.hidden = content.length === 0
    if (this.viewer) this.viewer.el.hidden = content.length > 0
  }

  private setNotes(notes: string[]): void {
    this.notes.replaceChildren(...notes.map((n) => h('li', {}, n)))
  }
}
