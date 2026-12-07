import type { DisplayDetails, DisplayListItem, DisplayUser, SceneResult } from '@shared/model'
import type { ModelService } from './models'
import { modelName } from '@shared/text'
import { plural } from '@shared/text'

/**
 * Spell visuals (SpellVisual.dbc): the id a spell sets in Spell.dbc SpellVisual. A visual has
 * parts (precast, cast, missile, impact…); each part is a SpellVisualKit that puts effect
 * models (SpellVisualEffectName.dbc) at places on the caster or target: head, hands, chest…
 * Only reads the DBC files.
 */

/** SpellVisual.dbc fields that point at a kit, with the part's name. Field 8 is the missile model. */
const PARTS: [field: number, id: string, label: string][] = [
  [1, 'precast', 'Precast'],
  [2, 'cast', 'Cast'],
  [8, 'missile', 'Missile'],
  [3, 'impact', 'Impact'],
  [14, 'casterImpact', 'Caster impact'],
  [15, 'targetImpact', 'Target impact'],
  [4, 'state', 'State (aura)'],
  [5, 'stateDone', 'State done'],
  [6, 'channel', 'Channel'],
  [22, 'missileTargeting', 'Missile targeting'],
  [23, 'instantArea', 'Instant area'],
  [24, 'impactArea', 'Impact area'],
  [25, 'persistentArea', 'Persistent area']
]

/** SpellVisualKit effect fields → where on the character (M2 attachment id, -1 = at the feet/origin). */
const KIT_SLOTS: [field: number, label: string, attachment: number][] = [
  [3, 'Head', 20],
  [4, 'Chest', 15],
  [5, 'Base', 19],
  [6, 'Left hand', 21],
  [7, 'Right hand', 22],
  [8, 'Breath', 17],
  [9, 'Left weapon', 2],
  [10, 'Right weapon', 1],
  [11, 'Special 1', 23],
  [12, 'Special 2', 24],
  [13, 'Special 3', 25],
  [14, 'World', -1]
]

export interface SpellEffect {
  /** SpellVisualEffectName id. */
  effect: number
  path: string
  slot: string
  /** M2 attachment id on the caster, -1 for none. */
  attachment: number
}

interface VisualPart {
  id: string
  label: string
  kit: number
  effects: SpellEffect[]
}

interface Visual {
  id: number
  parts: VisualPart[]
  spells: DisplayUser[]
}

export class SpellVisuals {
  private cache: { key: string; visuals: Map<number, Visual>; list: DisplayListItem[] } | null = null

  constructor(
    private readonly models: ModelService,
    private readonly dbcPath: () => string
  ) {}

  list(): DisplayListItem[] {
    return this.load().list
  }

  details(id: number): DisplayDetails | null {
    const v = this.load().visuals.get(id)
    if (!v) return null
    const fields: [string, string][] = [['Visual ID', String(id)]]
    for (const part of v.parts) {
      const effects = part.effects.map((e) => `${modelName(e.path)} (${e.slot})`).join(', ')
      fields.push([part.label, `${part.kit ? `Kit ${part.kit}: ` : ''}${effects || 'no models'}`])
    }
    return {
      entry: id,
      fields,
      parts: v.parts.filter((p) => p.effects.length).map((p) => ({ value: p.id, label: p.label }))
    }
  }

  /** Spells (Spell.dbc) that use the visual. */
  users(id: number): DisplayUser[] {
    return this.load().visuals.get(id)?.spells ?? []
  }

  /** One part of a visual: its effect models on their own, all at the origin. */
  scene(id: number, part: string | undefined): SceneResult {
    const v = this.load().visuals.get(id)
    if (!v) return { unavailable: `Visual ${id} is not in SpellVisual.dbc.` }
    const withModels = v.parts.filter((p) => p.effects.length)
    const chosen = withModels.find((p) => p.id === part) ?? withModels[0]
    if (!chosen) return { unavailable: 'This visual has no models (it may only play sounds or animations).' }
    return this.models.effectScene(chosen.effects, false)
  }

  private load(): { visuals: Map<number, Visual>; list: DisplayListItem[] } {
    const key = this.dbcPath()
    if (this.cache?.key === key) return this.cache

    const names = this.models.dbc('SpellVisualEffectName.dbc')
    const effectPath = new Map<number, string>()
    for (let r = 0; r < names.records; r++) effectPath.set(names.uint(r, 0), names.string(r, 2))
    const effect = (id: number, slot: string, attachment: number): SpellEffect | null => {
      const path = effectPath.get(id)
      return path ? { effect: id, path, slot, attachment } : null
    }

    // Kit → its effect models, from SpellVisualKit and SpellVisualKitModelAttach.
    const kitEffects = new Map<number, SpellEffect[]>()
    const kits = this.models.dbc('SpellVisualKit.dbc')
    for (let r = 0; r < kits.records; r++) {
      const list: SpellEffect[] = []
      for (const [field, slot, attachment] of KIT_SLOTS) {
        const e = effect(kits.uint(r, field), slot, attachment)
        if (e) list.push(e)
      }
      kitEffects.set(kits.uint(r, 0), list)
    }
    const attach = this.models.dbc('SpellVisualKitModelAttach.dbc')
    for (let r = 0; r < attach.records; r++) {
      const kit = attach.uint(r, 1)
      const point = attach.uint(r, 3)
      const e = effect(
        attach.uint(r, 2),
        point === 0xffffffff ? 'Attached' : `Attachment ${point}`,
        point === 0xffffffff ? -1 : point
      )
      if (!e) continue
      const list = kitEffects.get(kit)
      if (list) list.push(e)
      else kitEffects.set(kit, [e])
    }

    // Spells per visual.
    const spellsByVisual = new Map<number, DisplayUser[]>()
    const spells = this.models.dbc('Spell.dbc')
    for (let r = 0; r < spells.records; r++) {
      const spell = { entry: spells.uint(r, 0), name: spells.localized(r, 136) }
      for (const field of [131, 132]) {
        const visual = spells.uint(r, field)
        if (!visual) continue
        const list = spellsByVisual.get(visual) ?? []
        if (!list.some((s) => s.entry === spell.entry)) list.push(spell)
        spellsByVisual.set(visual, list)
      }
    }

    const visuals = new Map<number, Visual>()
    const list: DisplayListItem[] = []
    const sv = this.models.dbc('SpellVisual.dbc')
    for (let r = 0; r < sv.records; r++) {
      const id = sv.uint(r, 0)
      const parts: VisualPart[] = []
      for (const [field, partId, label] of PARTS) {
        const value = sv.uint(r, field)
        if (!value) continue
        if (partId === 'missile') {
          const e = effect(value, 'Missile', -1)
          parts.push({ id: partId, label, kit: 0, effects: e ? [e] : [] })
        } else {
          parts.push({ id: partId, label, kit: value, effects: kitEffects.get(value) ?? [] })
        }
      }
      const spellList = spellsByVisual.get(id) ?? []
      const models = [...new Set(parts.flatMap((p) => p.effects.map((e) => modelName(e.path))))]
      visuals.set(id, { id, parts, spells: spellList })
      list.push({
        entry: id,
        name: spellList[0]?.name || `Visual ${id}`,
        sub: models.slice(0, 4).join(', ') + (models.length > 4 ? ` +${models.length - 4}` : ''),
        label: spellList.length ? `${plural(spellList.length, 'spell')}` : 'Unused',
        showAs: models.length ? 1 : 0
      })
    }
    this.cache = { key, visuals, list }
    return this.cache
  }
}
