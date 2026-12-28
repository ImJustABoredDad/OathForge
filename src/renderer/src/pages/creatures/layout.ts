import {
  faBolt,
  faBox,
  faFlag,
  faGaugeHigh,
  faIdCard,
  faPlus,
  faPuzzlePiece,
  faShieldHalved,
  faTrash
} from '@fortawesome/free-solid-svg-icons'
import { creatureEquipTemplate, creatureTemplateAddon, type CreatureRecord } from '@shared/creature/tables'
import { defaultRow } from '@shared/schema'
import type { EditorContext, EditorTab, SectionDef } from '../../components/record/record-editor'
import { addonTab } from '../../components/record/addon-tab'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { CREATURE_QUEST_TABLES, NPC_FLAG_QUESTGIVER } from '@shared/quest/tables'
import { asNumber } from '@shared/schema'
import { late, provider } from '../../plugins/providers'
import { faPersonRunning, faWandSparkles } from '@fortawesome/free-solid-svg-icons'
import {
  creatureOnkillReputation,
  creatureResistances,
  creatureSpells,
  creatureTemplateMovement
} from '@shared/creature/tables'
import { optionalRow } from '../../components/record/addon-tab'

/**
 * Where every column appears. Each creature_template column is listed exactly once
 * (entry is shown in the editor header). Addon and Equipment have their own content.
 */
export const CREATURE_TABS: EditorTab<CreatureRecord>[] = [
  {
    id: 'general',
    label: 'General',
    icon: faIdCard,
    sections: [
      { title: 'Name', columns: ['name', 'subname', 'IconName'] },
      {
        title: 'Level & Faction',
        columns: ['minlevel', 'maxlevel', 'exp', 'faction', 'rank', 'unit_class', 'type', 'family', 'RacialLeader']
      },
      {
        // AzerothCore has a scale and a chance for each model (creature_template_model); TrinityCore one scale for all.
        title: 'Models',
        columns: [...[1, 2, 3, 4].flatMap((i) => [`modelid${i}`, `modelscale${i}`, `modelchance${i}`]), 'scale'],
        perRow: (columns) => (columns.includes('modelscale1') ? 3 : undefined)
      },
      { title: 'Interaction', columns: ['gossip_menu_id', 'npcflag'] }
    ]
  },
  {
    id: 'stats',
    label: 'Stats',
    icon: faGaugeHigh,
    sections: [
      {
        title: 'Health, Mana & Armor',
        columns: ['HealthModifier', 'ManaModifier', 'ArmorModifier', 'ExperienceModifier', 'RegenHealth']
      },
      {
        title: 'Damage',
        columns: ['DamageModifier', 'dmgschool', 'BaseAttackTime', 'RangeAttackTime', 'BaseVariance', 'RangeVariance']
      },
      {
        title: 'Movement',
        columns: [
          'MovementType',
          'speed_walk',
          'speed_run',
          'speed_swim',
          'speed_flight',
          'HoverHeight',
          'detection_range',
          'movementId'
        ]
      }
    ]
  },
  {
    id: 'flags',
    label: 'Flags',
    icon: faFlag,
    sections: [
      { title: 'Unit Flags', columns: ['unit_flags'] },
      { title: 'Unit flags 2', columns: ['unit_flags2'] },
      { title: 'Type Flags', columns: ['type_flags'] },
      { title: 'Extra Flags', columns: ['flags_extra'] },
      { title: 'Dynamic Flags', columns: ['dynamicflags'] }
    ]
  },
  {
    id: 'immunities',
    label: 'Immunities',
    icon: faShieldHalved,
    sections: [
      { title: 'Spell Schools', columns: ['spell_school_immune_mask'] },
      { title: 'Mechanics', columns: ['mechanic_immune_mask'] },
      // AzerothCore: a row of creature_immunities instead of the two masks.
      { title: 'Immunities', columns: ['CreatureImmunitiesId'] }
    ]
  },
  {
    id: 'loot',
    label: 'Loot & AI',
    icon: faPuzzlePiece,
    sections: [
      { title: 'Loot', columns: ['lootid', 'pickpocketloot', 'skinloot', 'mingold', 'maxgold'] },
      { title: 'AI & Scripts', columns: ['AIName', 'ScriptName', 'StringId'] },
      {
        title: 'Linked Creatures',
        columns: ['KillCredit1', 'KillCredit2', 'difficulty_entry_1', 'difficulty_entry_2', 'difficulty_entry_3']
      },
      { title: 'Pet, Vehicle & Other', columns: ['PetSpellDataId', 'VehicleId', 'VerifiedBuild'] }
    ]
  },
  {
    id: 'addon',
    label: 'Addon',
    icon: faBolt,
    render: renderAddon,
    isDirty: (draft, original) => JSON.stringify(draft.addon) !== JSON.stringify(original.addon)
  },
  {
    id: 'equipment',
    label: 'Equipment',
    icon: faBox,
    render: equipmentTab,
    isDirty: (draft, original) => JSON.stringify(draft.equipment) !== JSON.stringify(original.equipment)
  },
  {
    id: 'spells',
    label: 'Spells',
    icon: faWandSparkles,
    render: spellsTab,
    isDirty: changed('spells', 'resistances')
  },
  {
    id: 'extra',
    label: 'Movement & Rep',
    icon: faPersonRunning,
    render: extraTab,
    isDirty: changed('movement', 'onkillReputation')
  },
  late(() =>
    provider('giverQuestsTab')<CreatureRecord>({
      tables: CREATURE_QUEST_TABLES,
      noun: 'creature',
      problem: (r) => (asNumber(r.template.npcflag) & NPC_FLAG_QUESTGIVER ? null : CREATURE_NOT_GIVER)
    })
  )
]

/** Key prefixes of the creature's other tables, for "changed" markers and issues. */
export const EXTRA_PREFIX = { spells: 'sp', resistances: 'rs', movement: 'mv', onkillReputation: 'rp' } as const

function changed(...keys: (keyof CreatureRecord)[]) {
  return (draft: CreatureRecord, original: CreatureRecord): boolean =>
    keys.some((k) => JSON.stringify(draft[k]) !== JSON.stringify(original[k]))
}

/** creature_template_spell (8 bar slots) and creature_template_resistance (6 schools). */
function spellsTab(ctx: EditorContext<CreatureRecord>): Node[] {
  return [
    h(
      'p',
      { class: 'tab-intro muted' },
      'creature_template_spell and creature_template_resistance. An empty slot or school has no row; saving changes only the rows that differ.'
    ),
    ctx.section(
      { title: 'Spells', columns: creatureSpells.fields.map((f) => f.column), perRow: 2 },
      creatureSpells,
      EXTRA_PREFIX.spells,
      () => ctx.draft().spells
    ),
    ctx.section(
      { title: 'Resistances', columns: creatureResistances.fields.map((f) => f.column), perRow: 3 },
      creatureResistances,
      EXTRA_PREFIX.resistances,
      () => ctx.draft().resistances
    )
  ]
}

/** creature_template_movement and creature_onkill_reputation: optional rows. */
function extraTab(ctx: EditorContext<CreatureRecord>): Node[] {
  return [
    h('h3', { class: 'tab-subtitle' }, 'Movement'),
    h(
      'p',
      { class: 'tab-intro muted' },
      'creature_template_movement: how the creature can move. Without a row, or with an empty value, the server uses its default (runs, swims, doesn’t fly).'
    ),
    ...optionalRow(ctx, {
      part: 'movement',
      table: creatureTemplateMovement,
      prefix: EXTRA_PREFIX.movement,
      rowLabel: 'movement row',
      empty: 'No creature_template_movement row: server defaults.',
      newRow: () => ({ CreatureId: ctx.entry() }),
      sections: [
        { title: 'Movement', columns: ['Ground', 'Swim', 'Flight', 'Rooted'] },
        { title: 'Pace', columns: ['Chase', 'Random', 'InteractionPauseTimer'] }
      ]
    }),
    h('h3', { class: 'tab-subtitle' }, 'Reputation on Kill'),
    h(
      'p',
      { class: 'tab-intro muted' },
      'creature_onkill_reputation: reputation a player gains (or loses) for killing the creature.'
    ),
    ...optionalRow(ctx, {
      part: 'onkillReputation',
      table: creatureOnkillReputation,
      prefix: EXTRA_PREFIX.onkillReputation,
      rowLabel: 'reputation row',
      empty: 'No creature_onkill_reputation row: killing it gives no reputation.',
      newRow: () => ({ creature_id: ctx.entry(), MaxStanding1: 7, MaxStanding2: 7 }),
      sections: [
        {
          title: 'Faction 1',
          columns: ['RewOnKillRepFaction1', 'RewOnKillRepValue1', 'MaxStanding1', 'IsTeamAward1']
        },
        {
          title: 'Faction 2',
          columns: ['RewOnKillRepFaction2', 'RewOnKillRepValue2', 'MaxStanding2', 'IsTeamAward2']
        },
        { title: 'Teams', columns: ['TeamDependent'] }
      ]
    })
  ]
}

/** Shown when a creature has quests but lacks the flag. */
export const CREATURE_NOT_GIVER =
  'It has no Quest giver NPC flag (General → NPC flags), so it won’t offer or take these quests.'

const ADDON_SECTIONS: SectionDef[] = [
  { title: 'Movement & Mount', columns: ['path_id', 'mount', 'MountCreatureID'] },
  { title: 'Appearance', columns: ['StandState', 'AnimTier', 'SheathState', 'emote', 'visibilityDistanceType'] },
  { title: 'Auras', columns: ['auras'] },
  { title: 'Visibility Flags', columns: ['VisFlags'] },
  { title: 'PvP Flags', columns: ['PvPFlags'] }
]

const EQUIPMENT_COLUMNS = ['ID', 'ItemID1', 'ItemID2', 'ItemID3', 'VerifiedBuild']

/** creature_template_addon. */
function renderAddon(ctx: EditorContext<CreatureRecord>): Node[] {
  return addonTab(ctx, {
    table: creatureTemplateAddon,
    sections: ADDON_SECTIONS,
    noun: 'creature',
    intro:
      'creature_template_addon applies to every spawn of this creature. A spawn’s own creature_addon row overrides it.'
  })
}

/** creature_equip_template: one panel per set, fields with key prefix `e:<index>`. */
function equipmentTab(ctx: EditorContext<CreatureRecord>): Node[] {
  const intro = h(
    'p',
    { class: 'tab-intro muted' },
    'Spawns choose a set with creature.equipment_id: 0 = none, -1 = random, otherwise the set number.'
  )
  const add = h('button', { class: 'btn' }, fa(faPlus), 'Add Equipment Set')
  add.addEventListener('click', () => {
    const sets = ctx.draft().equipment
    const next = Math.max(0, ...sets.map((e) => Number(e.ID) || 0)) + 1
    sets.push({ ...defaultRow(creatureEquipTemplate), CreatureID: ctx.entry(), ID: next })
    ctx.rebuild()
  })
  const sets = ctx.draft().equipment.map((row, index) => {
    const remove = h('button', { class: 'btn small ghost' }, fa(faTrash), 'Remove')
    remove.addEventListener('click', () => {
      ctx.draft().equipment.splice(index, 1)
      ctx.rebuild()
    })
    return ctx.section(
      { title: `Equipment set ${row.ID}`, columns: EQUIPMENT_COLUMNS },
      creatureEquipTemplate,
      `e:${index}`,
      () => ctx.draft().equipment[index]!,
      [remove]
    )
  })
  return [
    intro,
    ...sets,
    sets.length ? h('div', {}, add) : h('div', { class: 'empty-state' }, h('p', {}, 'No equipment sets.'), add)
  ]
}
