import {
  faBoxOpen,
  faFlag,
  faGaugeHigh,
  faGem,
  faIdCard,
  faListCheck,
  faWandSparkles,
  faKhanda
} from '@fortawesome/free-solid-svg-icons'
import { spellDescription } from '../../components/spell-description'
import { itemTemplate, type ItemRecord } from '@shared/item/tables'
import type { EditorTab, SectionDef } from '../../components/record/record-editor'

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1)

const statColumns = range(10).flatMap((i) => [`stat_type${i}`, `stat_value${i}`])

const spellSections: SectionDef[] = range(5).map((i) => ({
  title: `Spell ${i}`,
  columns: [
    `spellid_${i}`,
    `spelltrigger_${i}`,
    `spellcharges_${i}`,
    `spellppmRate_${i}`,
    `spellcooldown_${i}`,
    `spellcategory_${i}`,
    `spellcategorycooldown_${i}`
  ]
}))

function withSpellDescriptions(sections: SectionDef[]): Pick<EditorTab<ItemRecord>, 'sections' | 'render'> {
  return {
    sections,
    render(ctx) {
      const row = () => ctx.draft().template
      return sections.map((section) => {
        const panel = ctx.section(section, itemTemplate, 't', row)
        const column = section.columns.find((key) => key === 'requiredspell' || key.startsWith('spellid_'))
        if (column) {
          const description = spellDescription()
          panel.append(description.el)
          const refresh = () => description.show(Number(row()[column]))
          ctx.onUpdate(refresh)
          refresh()
        }
        return panel
      })
    }
  }
}

/** Where every item_template column appears; each is listed exactly once (entry is in the header). */
export const ITEM_TABS: EditorTab<ItemRecord>[] = [
  {
    id: 'general',
    label: 'General',
    icon: faIdCard,
    sections: [
      {
        title: 'Name & Appearance',
        columns: [
          'name',
          'description',
          'displayid',
          'Quality',
          'class',
          'subclass',
          'InventoryType',
          'sheath',
          'Material',
          'SoundOverrideSubclass'
        ]
      },
      { title: 'Binding & Stacking', columns: ['bonding', 'stackable', 'maxcount', 'ItemLimitCategory', 'duration'] },
      { title: 'Vendor', columns: ['BuyPrice', 'SellPrice', 'BuyCount'] }
    ]
  },
  {
    id: 'requirements',
    label: 'Requirements',
    icon: faListCheck,
    ...withSpellDescriptions([
      {
        title: 'Level, Skill & Spell',
        columns: ['ItemLevel', 'RequiredLevel', 'RequiredSkill', 'RequiredSkillRank', 'requiredspell']
      },
      {
        title: 'Rank & Reputation',
        columns: ['requiredhonorrank', 'RequiredCityRank', 'RequiredReputationFaction', 'RequiredReputationRank']
      },
      { title: 'Only Usable In', columns: ['area', 'Map', 'HolidayId'] },
      { title: 'Classes', columns: ['AllowableClass'] },
      { title: 'Races', columns: ['AllowableRace'] }
    ])
  },
  {
    id: 'stats',
    label: 'Stats',
    icon: faGaugeHigh,
    sections: [
      { title: 'Stats', columns: ['StatsCount', 'ScalingStatDistribution', 'ScalingStatValue'] },
      { title: 'Stat Slots', columns: statColumns, perRow: 4 },
      {
        title: 'Armor & Resistances',
        columns: [
          'armor',
          'block',
          'ArmorDamageModifier',
          'holy_res',
          'fire_res',
          'nature_res',
          'frost_res',
          'shadow_res',
          'arcane_res'
        ]
      }
    ]
  },
  {
    id: 'weapon',
    label: 'Weapon',
    icon: faKhanda,
    sections: [
      {
        title: 'Damage',
        columns: ['dmg_min1', 'dmg_max1', 'dmg_type1', 'dmg_min2', 'dmg_max2', 'dmg_type2'],
        perRow: 3
      },
      { title: 'Weapon', columns: ['delay', 'ammo_type', 'RangedModRange', 'MaxDurability'] }
    ]
  },
  { id: 'spells', label: 'Spells', icon: faWandSparkles, ...withSpellDescriptions(spellSections) },
  {
    id: 'sockets',
    label: 'Sockets',
    icon: faGem,
    sections: [
      {
        title: 'Sockets',
        columns: [
          'socketColor_1',
          'socketContent_1',
          'socketColor_2',
          'socketContent_2',
          'socketColor_3',
          'socketContent_3'
        ],
        perRow: 2
      },
      { title: 'Bonus & Gem', columns: ['socketBonus', 'GemProperties'] }
    ]
  },
  {
    id: 'flags',
    label: 'Flags',
    icon: faFlag,
    sections: [
      { title: 'Flags', columns: ['Flags'] },
      { title: 'Extra Flags', columns: ['FlagsExtra'] },
      { title: 'Custom Flags', columns: ['flagsCustom'] }
    ]
  },
  {
    id: 'other',
    label: 'Other',
    icon: faBoxOpen,
    sections: [
      { title: 'Text & Quest', columns: ['PageText', 'LanguageID', 'PageMaterial', 'startquest'] },
      { title: 'Loot & Money', columns: ['DisenchantID', 'RequiredDisenchantSkill', 'minMoneyLoot', 'maxMoneyLoot'] },
      { title: 'Random Stats, Sets & Tools', columns: ['RandomProperty', 'RandomSuffix', 'itemset', 'TotemCategory'] },
      { title: 'Container', columns: ['ContainerSlots', 'BagFamily'] },
      { title: 'Other', columns: ['lockid', 'FoodType', 'ScriptName', 'VerifiedBuild'] }
    ]
  }
]
