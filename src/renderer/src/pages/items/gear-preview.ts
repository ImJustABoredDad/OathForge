import { faShieldHalved } from '@fortawesome/free-solid-svg-icons'
import type { OutfitPiece } from '@shared/model'
import type { Row } from '@shared/schema'
import { loadTooltipInfo } from '../../components/preview/item-preview'
import { buildItemTooltip, iconCanvas } from '../../components/preview/item-tooltip'
import { modelViewSettings, PreviewPanel } from '../../components/preview/preview-panel'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'

export function gearPreview() {
  const panel = new PreviewPanel({ zoomOut: 1.12 })
  panel.el.classList.add('gear-model')
  let timer: number | undefined
  let key = ''
  return {
    el: panel.el,
    show(parts: OutfitPiece[]) {
      const pieces = parts.filter((p) => p.displayId > 0)
      const next = JSON.stringify(pieces)
      if (next === key) return
      key = next
      window.clearTimeout(timer)
      if (!pieces.length) {
        void panel.setScene(null, async () => ({ unavailable: '' }), 'No displays selected.')
        return
      }
      timer = window.setTimeout(() => {
        void panel.setScene(next, async () => {
          const { race, gender } = await modelViewSettings()
          return window.api.displays.outfit(pieces, { race, gender })
        })
      }, 150)
    },
    dispose() {
      window.clearTimeout(timer)
      panel.dispose()
    }
  }
}

export function gearIcon(label: string, row: () => Row) {
  const fallback = fa(faShieldHalved)
  const el = h('button', { type: 'button', class: 'gear-icon', 'aria-label': label + ' item tooltip' }, fallback)
  let displayId = 0
  let timer: number | undefined
  let version = 0
  let tip: HTMLElement | undefined
  function hide() {
    version++
    tip?.remove()
    tip = undefined
    document.removeEventListener('scroll', hide, true)
  }
  async function show() {
    hide()
    const request = version
    document.addEventListener('scroll', hide, true)
    let content: HTMLElement
    try {
      const template = row()
      content = await buildItemTooltip(template, await loadTooltipInfo({ template }))
    } catch (err) {
      content = h('div', { class: 'game-tooltip' }, errorMessage(err))
    }
    if (request !== version || !el.isConnected) return
    tip = content
    tip.classList.add('gear-hover')
    document.body.append(tip)
    const rect = el.getBoundingClientRect()
    const left = rect.right + 10 + tip.offsetWidth <= innerWidth ? rect.right + 10 : rect.left - tip.offsetWidth - 10
    tip.style.left = Math.max(8, left) + 'px'
    tip.style.top = Math.max(8, Math.min(rect.top, innerHeight - tip.offsetHeight - 8)) + 'px'
  }
  el.onmouseenter = el.onfocus = show
  el.onmouseleave = el.onblur = hide
  return {
    el,
    update(id: number) {
      if (displayId === id) return
      displayId = id
      window.clearTimeout(timer)
      el.replaceChildren(fallback)
      if (id)
        timer = window.setTimeout(async () => {
          const info = await loadTooltipInfo({ template: { displayid: id } })
          if (!info?.icon) return
          const icon = await iconCanvas(info.icon, 32)
          if (displayId === id) el.replaceChildren(icon)
        }, 150)
    },
    dispose() {
      window.clearTimeout(timer)
      hide()
    }
  }
}
