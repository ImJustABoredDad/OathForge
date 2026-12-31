import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { defaultRow, type Row } from '@shared/schema'
import {
  MAX_REAGENTS,
  skillLine,
  skillLineAbility,
  skillRaceClassInfo,
  type ProfessionListItem,
  type ProfessionRecord,
  type ProfessionUsage,
  type RecipeInfo,
  type RecipeSpell,
  SPELL_EXTRA_COLUMNS,
  type SkillSpell,
  type SkillTier
} from '@shared/profession/tables'
import { TITLE_LOCALES } from '@shared/title/tables'
import { DatabasePool } from '../database/pool'
import { sql } from '../database/queries'
import {
  assertEntryFree,
  checkEntry,
  checkName,
  copySource,
  lockRow,
  readNumber,
  type Queryable
} from '../database/repository'
import { pickRow, sanitizeRow } from '../database/rows'
import type { SettingsStore } from '../settings/store'
import { askToImport } from './not-imported'

/** MySQL errors that mean the DBC database or one of its tables isn't there. */

/** SPELL_EFFECT_CREATE_ITEM: the effect a recipe's spell has. */
const EFFECT_CREATE_ITEM = 24

/** Spell.dbc string columns (name, rank, description, tooltip in every locale) that a copied spell must not carry over from its template. */
const SPELL_TEXT = new RegExp(`^spell_(name|subtext|desc|tooltip)_(${TITLE_LOCALES.map((l) => l.id).join('|')})$`)

const num = (v: unknown): number => Number(v ?? 0)

/**
 * Professions: SkillLine.dbc, SkillLineAbility.dbc and SkillRaceClassInfo.dbc in the DBC database
 * (settings: mysql.dbcDatabase), plus the Spell.dbc columns of the recipes (what a spell makes and
 * needs). A profession is its skillline row, its abilities (recipes) and its race/class rows,
 * read and written together in one transaction. Every write runs from a button; Export writes the
 * files.
 */
export class ProfessionRepository {
  private readonly db: DatabasePool

  constructor(private readonly settings: SettingsStore) {
    // The same connection settings, with the DBC database as the default database.
    this.db = new DatabasePool(settings, (cfg) => cfg.dbcDatabase)
  }

  /** Lets go of the connections this repository opened (its tool was turned off). */
  dispose(): void {
    this.db.close()
  }

  async list(): Promise<ProfessionListItem[]> {
    try {
      const [[rows], [icons]] = await Promise.all([
        this.db.pool().query<RowDataPacket[]>(sql('profession.list')),
        this.db.pool().query<RowDataPacket[]>(sql('profession.icons'))
      ])
      const iconOf = new Map(icons.map((r) => [num(r.id), num(r.icon_id)]))
      return rows.map((r) => ({
        entry: num(r.id),
        name: String(r.name_enus ?? ''),
        category: num(r.category),
        recipes: num(r.recipes),
        rules: num(r.rules),
        icon: iconOf.get(num(r.id)) ?? 0
      }))
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /** Pass the transaction's connection when reading back inside one, or the read sees the old rows. */
  async load(id: number, conn: Queryable = this.db.pool()): Promise<ProfessionRecord | null> {
    try {
      const [skills] = await conn.query<RowDataPacket[]>(sql('profession.load_skill'), [id])
      if (!skills[0]) return null
      const [abilities] = await conn.query<RowDataPacket[]>(sql('profession.load_abilities'), [id])
      const [races] = await conn.query<RowDataPacket[]>(sql('profession.load_races'), [id])
      return {
        skill: pickRow(skillLine, skills[0]),
        abilities: abilities.map((r) => pickRow(skillLineAbility, r)),
        races: races.map((r) => pickRow(skillRaceClassInfo, r)),
        spells: []
      }
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /**
   * Updates the skill and replaces its abilities and race/class rows (new rows get the next free
   * ids), and writes the recipe spells the abilities use: copies of their template for new ones,
   * the crafting columns for changed ones. One transaction.
   */
  async save(record: ProfessionRecord): Promise<ProfessionRecord> {
    const id = checkEntry(record.skill.id, 'ID')
    const skill = sanitizeRow(skillLine, { ...record.skill, id })
    const abilities = record.abilities.map((r) => sanitizeRow(skillLineAbility, { ...r, skill_line: id }))
    const races = record.races.map((r) => sanitizeRow(skillRaceClassInfo, { ...r, skill_id: id }))
    const used = new Set(abilities.map((a) => num(a.spell_id)))
    const spells = record.spells.filter((s) => used.has(s.id))
    return this.db.transaction(async (conn) => {
      await lockRow(conn, sql('profession.lock_skill'), [id], `Skill ${id}`)
      const { id: _id, ...fields } = skill
      await conn.query(sql('profession.update_skill'), [fields, id])
      for (const spell of spells) await this.writeSpell(conn, spell)
      await this.replace(conn, id, abilities, races)
      return (await this.load(id, conn))!
    })
  }

  /**
   * New: a profession (category Professions) with one race/class row copied from an existing
   * profession (so it can be learned right away). Duplicate: a copy of the skill and its race/class
   * rows; the recipes are not copied (a spell belongs to one skill line).
   */
  async create(id: number, name: string, copyFrom?: number): Promise<ProfessionRecord> {
    checkEntry(id, 'ID')
    const trimmed = checkName(name)
    let skill: Row = { ...defaultRow(skillLine), can_link: 1 }
    let races: Row[] = []
    if (copyFrom !== undefined) {
      const source = await copySource(this.load(copyFrom), `Skill ${copyFrom}`)
      skill = source.skill
      races = source.races.map((r) => ({ ...r, id: 0 }))
    } else {
      const [rules] = await this.db.pool().query<RowDataPacket[]>(sql('profession.default_rule'))
      if (rules[0]) races = [{ ...pickRow(skillRaceClassInfo, rules[0]), id: 0, race_mask: 0, class_mask: 0 }]
    }
    return this.db.transaction(async (conn) => {
      await assertEntryFree(conn, sql('profession.name_of_id'), [id], id)
      const row = sanitizeRow(skillLine, { ...skill, id, name_enus: trimmed })
      await conn.query(sql('profession.insert_skill'), [row])
      await this.replace(conn, id, [], races)
      return (await this.load(id, conn))!
    })
  }

  /** Deletes the skill, its abilities and its race/class rows. The spells are left alone. */
  async delete(id: number): Promise<void> {
    await this.db.transaction(async (conn) => {
      await conn.query(sql('profession.delete_abilities'), [id])
      await conn.query(sql('profession.delete_races'), [id])
      await conn.query(sql('profession.delete_skill'), [id])
    })
  }

  async nextEntry(): Promise<number> {
    try {
      return await readNumber(this.db.pool(), sql('profession.next_skill'), [], 'next')
    } catch (err) {
      throw this.friendly(err)
    }
  }

  async usage(id: number): Promise<ProfessionUsage> {
    const pool = this.db.pool()
    return {
      recipes: await readNumber(pool, sql('profession.count_abilities'), [id]),
      rules: await readNumber(pool, sql('profession.count_races'), [id])
    }
  }

  /** SkillTiers.dbc: the value each rank reaches, for the Tier list. */
  async tiers(): Promise<SkillTier[]> {
    try {
      const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('profession.tiers'))
      return rows.map((r) => ({
        id: num(r.id),
        values: Array.from({ length: 16 }, (_, i) => num(r[`value_${i + 1}`])).filter((v) => v > 0)
      }))
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /** The next free spell id (above every spell in the database). */
  async nextSpellId(): Promise<number> {
    try {
      return await readNumber(this.db.pool(), sql('profession.next_spell'), [], 'next')
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /** What the given spells make and need, for the recipe grid. Spells that aren't in the database are left out. */
  async recipeInfo(ids: number[]): Promise<RecipeInfo[]> {
    const wanted = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))]
    if (!wanted.length) return []
    try {
      const out: RecipeInfo[] = []
      for (let i = 0; i < wanted.length; i += 500) {
        const part = [wanted.slice(i, i + 500)]
        const [[rows], [crafting]] = await Promise.all([
          this.db.pool().query<RowDataPacket[]>(sql('profession.recipe_info'), part),
          this.db.pool().query<RowDataPacket[]>(sql('profession.crafting_spells'), part)
        ])
        const crafts = new Set(crafting.map((r) => num(r.id)))
        for (const r of rows) out.push(describeSpell(r, crafts.has(num(r.id))))
      }
      return out
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /** The spells that teach the skill's ranks: Skill effect (118) with the skill as its value. */
  async skillSpells(skill: number): Promise<SkillSpell[]> {
    try {
      const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('profession.skill_spells'), Array(5).fill(skill))
      return rows.map((r) => ({
        id: num(r.id),
        name: String(r.spell_name_enus ?? ''),
        rank: String(r.spell_subtext_enus ?? ''),
        icon: num(r.spell_icon_id),
        tier: num(r.tier)
      }))
    } catch (err) {
      throw this.friendly(err)
    }
  }

  // ── Writing ──────────────────────────────────────────────────────

  /** Replaces the skill's abilities and race/class rows; rows without an id get the next free one. */
  private async replace(conn: PoolConnection, skill: number, abilities: Row[], races: Row[]): Promise<void> {
    await conn.query(sql('profession.delete_abilities'), [skill])
    await conn.query(sql('profession.delete_races'), [skill])
    let nextAbility = await readNumber(conn, sql('profession.next_ability'), [], 'next')
    for (const row of abilities) {
      const id = num(row.id) > 0 ? num(row.id) : nextAbility++
      nextAbility = Math.max(nextAbility, id + 1)
      await conn.query(sql('profession.insert_ability'), [{ ...row, id, skill_line: skill }])
    }
    let nextRace = await readNumber(conn, sql('profession.next_race'), [], 'next')
    for (const row of races) {
      const id = num(row.id) > 0 ? num(row.id) : nextRace++
      nextRace = Math.max(nextRace, id + 1)
      await conn.query(sql('profession.insert_race'), [{ ...row, id, skill_id: skill }])
    }
  }

  /** Writes one recipe spell: a copy of its template when it has one, else the crafting columns of the spell. */
  private async writeSpell(conn: PoolConnection, spell: RecipeSpell): Promise<void> {
    checkEntry(spell.id, 'Spell ID')
    if (spell.reagents.length > MAX_REAGENTS) throw new Error(`A spell has room for ${MAX_REAGENTS} reagents.`)
    for (const r of spell.reagents)
      if (!Number.isInteger(r.item) || r.item < 1 || !Number.isInteger(r.count) || r.count < 1)
        throw new Error(`Spell ${spell.id}: every reagent needs an item and a count of 1 or more.`)
    if (!Number.isInteger(spell.item) || spell.item < 0 || !Number.isInteger(spell.count) || spell.count < 1)
      throw new Error(`Spell ${spell.id}: the item it creates and its count must be whole numbers (count 1 or more).`)

    const crafting: Row = {}
    for (const [column, value] of Object.entries(spell.extra ?? {})) {
      if (!(SPELL_EXTRA_COLUMNS as readonly string[]).includes(column))
        throw new Error(`Spell column ${column} can't be changed here.`)
      if (!Number.isInteger(value) || value < 0)
        throw new Error(`Spell ${spell.id}: ${column} must be a whole number, 0 or more.`)
      crafting[column] = value
    }
    spell.reagents.forEach((r, i) => {
      crafting[`reagent_${i + 1}`] = r.item
      crafting[`reagent_count_${i + 1}`] = r.count
    })
    for (let i = spell.reagents.length + 1; i <= MAX_REAGENTS; i++) {
      crafting[`reagent_${i}`] = 0
      crafting[`reagent_count_${i}`] = 0
    }

    if (spell.template > 0) {
      await assertEntryFree(conn, sql('profession.spell_exists'), [spell.id], spell.id)
      const [rows] = await conn.query<RowDataPacket[]>(sql('profession.load_spell'), [spell.template])
      const source = rows[0]
      if (!source) throw new Error(`Spell ${spell.template}, the one to copy, isn't in the spell table.`)
      if (num(source.effect_1) !== EFFECT_CREATE_ITEM)
        throw new Error(`Spell ${spell.template} doesn't create an item, so it can't be copied as a recipe.`)
      if (!spell.item) throw new Error(`Spell ${spell.id}: pick the item it creates.`)
      const row: Row = { ...(source as Row), id: spell.id }
      // The copy has its own name and no text of the template's (every locale).
      for (const key of Object.keys(row)) {
        if (SPELL_TEXT.test(key)) row[key] = ''
      }
      row.spell_name_enus = spell.name.trim()
      Object.assign(row, crafting, {
        effect_item_type_1: spell.item,
        effect_base_points_1: spell.count - 1,
        effect_die_sides_1: 1
      })
      await conn.query(sql('profession.insert_spell'), [row])
      return
    }

    const [rows] = await conn.query<RowDataPacket[]>(sql('profession.load_spell'), [spell.id])
    const current = rows[0]
    if (!current) throw new Error(`Spell ${spell.id} isn't in the spell table.`)
    const changes: Row = { ...crafting }
    if (spell.name.trim()) changes.spell_name_enus = spell.name.trim()
    // The item columns are the first effect's; they only mean something for Create Item.
    if (num(current.effect_1) === EFFECT_CREATE_ITEM) {
      if (!spell.item) throw new Error(`Spell ${spell.id}: pick the item it creates.`)
      Object.assign(changes, { effect_item_type_1: spell.item, effect_base_points_1: spell.count - 1 })
    }
    await conn.query(sql('profession.update_spell'), [changes, spell.id])
  }

  private friendly(err: unknown): unknown {
    const db = this.settings.section('mysql').dbcDatabase
    return askToImport(
      err,
      `The ${db} database is missing a table the Skills page needs (skillline, skilllineability, skillraceclassinfo, skilltiers or spell). Import the DBC folder on the DBC page first.`
    )
  }
}

/** A recipe's crafting columns from a spell row. */
function describeSpell(r: RowDataPacket, crafting: boolean): RecipeInfo {
  const reagents: RecipeSpell['reagents'] = []
  for (let i = 1; i <= MAX_REAGENTS; i++) {
    const item = num(r[`reagent_${i}`])
    const count = num(r[`reagent_count_${i}`])
    if (item > 0 && count > 0) reagents.push({ item, count })
  }
  const creates = num(r.effect_1) === EFFECT_CREATE_ITEM
  return {
    id: num(r.id),
    name: String(r.spell_name_enus ?? ''),
    item: creates ? num(r.effect_item_type_1) : 0,
    count: creates ? num(r.effect_base_points_1) + 1 : 0,
    reagents,
    template: 0,
    extra: Object.fromEntries(SPELL_EXTRA_COLUMNS.map((c) => [c, num(r[c])])),
    creates,
    effects: [num(r.effect_1), num(r.effect_2), num(r.effect_3)].filter((e) => e > 0),
    description: String(r.spell_desc_enus ?? ''),
    icon: num(r.spell_icon_id),
    crafting
  }
}
