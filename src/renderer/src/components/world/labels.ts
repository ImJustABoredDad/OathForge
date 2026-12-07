import { Vector3, type PerspectiveCamera } from 'three'
import { h } from '../../lib/dom'

/**
 * Text over the 3D view: creature and object names, waypoint numbers. Labels are HTML elements
 * moved each frame to where their point projects; the elements are kept and reused by key.
 */

export interface Label {
  key: string
  text: string
  /** Render position the label sits over (its bottom centre). */
  x: number
  y: number
  z: number
  /** Style: 'creature', 'object', 'point', 'selected', 'point-active'. */
  kind: string
  /** A second line under the text: a creature's <subname>. */
  sub?: string
  /** Names: the colour, as in the game ('hostile' red, 'neutral' yellow, 'friendly' green). */
  reaction?: string
}

export class LabelLayer {
  readonly el: HTMLElement
  private readonly shown = new Map<
    string,
    { el: HTMLElement; text: string; sub: string; kind: string; reaction: string }
  >()
  private readonly temp = new Vector3()

  constructor() {
    this.el = h('div', { class: 'world-labels' })
  }

  /**
   * Shows these labels (and only these) for the camera; ones behind it or off screen are hidden.
   * Names that would cover a nearer name are left out (creatures standing together); the
   * selection and waypoint numbers always show.
   */
  update(labels: Label[], view: PerspectiveCamera, width: number, height: number): void {
    const keep = new Set<string>()
    const projected: { label: Label; x: number; y: number; z: number }[] = []
    for (const label of labels) {
      const p = this.temp.set(label.x, label.y, label.z).project(view)
      if (p.z < -1 || p.z > 1 || p.x < -1.1 || p.x > 1.1 || p.y < -1.1 || p.y > 1.1) continue
      projected.push({ label, x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height, z: p.z })
    }
    const always = (l: Label): boolean => l.kind !== 'creature' && l.kind !== 'object'
    projected.sort((a, b) => Number(always(b.label)) - Number(always(a.label)) || a.z - b.z)
    const taken: { x0: number; x1: number; y0: number; y1: number }[] = []
    for (const { label, x: px, y: py, z } of projected) {
      // Roughly the box the text takes (13px bold text, about 7.5px a letter; a second line under it).
      const half = Math.max(label.text.length, (label.sub?.length ?? 0) + 2) * 3.8 + 4
      const box = { x0: px - half, x1: px + half, y0: py - (label.sub ? 32 : 17), y1: py }
      if (!always(label) && taken.some((t) => t.x0 < box.x1 && box.x0 < t.x1 && t.y0 < box.y1 && box.y0 < t.y1)) {
        continue
      }
      if (label.kind !== 'point' && label.kind !== 'point-active') taken.push(box)
      keep.add(label.key)
      let entry = this.shown.get(label.key)
      if (!entry) {
        entry = { el: h('div', { class: 'world-label' }), text: '', sub: '', kind: '', reaction: '' }
        this.shown.set(label.key, entry)
        this.el.append(entry.el)
      }
      const sub = label.sub ?? ''
      if (entry.text !== label.text || entry.sub !== sub) {
        if (sub) entry.el.replaceChildren(h('div', {}, label.text), h('div', { class: 'world-label-sub' }, `<${sub}>`))
        else entry.el.textContent = label.text
        entry.text = label.text
        entry.sub = sub
      }
      const reaction = label.reaction ?? ''
      if (entry.reaction !== reaction) {
        if (reaction) entry.el.dataset.reaction = reaction
        else delete entry.el.dataset.reaction
        entry.reaction = reaction
      }
      if (entry.kind !== label.kind) {
        entry.el.dataset.kind = label.kind
        entry.kind = label.kind
      }
      entry.el.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px) translate(-50%, -100%)`
      // Nearer labels on top.
      entry.el.style.zIndex = String(Math.round((1 - z) * 100000))
    }
    for (const [key, entry] of this.shown) {
      if (keep.has(key)) continue
      entry.el.remove()
      this.shown.delete(key)
    }
  }

  clear(): void {
    this.el.replaceChildren()
    this.shown.clear()
  }
}
