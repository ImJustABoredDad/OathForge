import type { RowDataPacket } from 'mysql2/promise'
import type { Option } from '@shared/schema'
import { spell, type SpellIconItem, type SpellListItem, type SpellLists, type SpellUsage } from '@shared/spell/tables'
import { DatabasePool, type WorldDatabase } from '../database/pool'
import { sql } from '../database/queries'
import { readNumber } from '../database/repository'
import { SingleTableRepository } from '../database/single-table'
import type { SettingsStore } from '../settings/store'
import { askToImport, notImported } from './not-imported'

/** MySQL errors that mean the DBC database or its spell table isn't there. */

const num = (v: unknown): number => Number(v ?? 0)

/** SpellRange.dbc keeps its ranges as floats that the DBC database stores as the unsigned number with the same bits. */
function floatBits(v: unknown): number {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32LE(num(v) >>> 0)
  return buffer.readFloatLE()
}

/** Seconds as the game writes them: 1.5 s, 30 s, 2 min, 1 hour. */
function seconds(ms: number): string {
  const s = ms / 1000
  if (s >= 3600 && s % 3600 === 0) return `${s / 3600} hour${s === 3600 ? '' : 's'}`
  if (s >= 60 && s % 60 === 0) return `${s / 60} min`
  return `${+s.toFixed(2)} s`
}

/** Values for a new spell, on top of the column defaults: instant, self only, the question mark icon, physical. */
const NEW_SPELL = { cast_time_index: 1, range_index: 1, spell_icon_id: 1, active_icon_id: 0, school_mask: 1 }

/**
 * Spell.dbc in the DBC database (settings: mysql.dbcDatabase): list, New, Duplicate, Save and
 * Delete, each run only from its button. The small tables the dropdowns use are read when the
 * page opens. Export writes the file.
 */
export class SpellRepository extends SingleTableRepository<SpellListItem> {
  constructor(private readonly settings: SettingsStore) {
    // The same connection settings, with the DBC database as the default database.
    super(new DatabasePool(settings, (cfg) => cfg.dbcDatabase) as WorldDatabase, spell, {
      listColumns: ['id'],
      newRow: NEW_SPELL,
      nameColumn: 'spell_name_enus',
      noun: 'Spell',
      owner: 'spells'
    })
  }

  /** Lets go of the connections this repository opened (its tool was turned off). */
  dispose(): void {
    ;(this.db as unknown as DatabasePool).close()
  }

  override async list(): Promise<SpellListItem[]> {
    try {
      const [[rows], [crafted]] = await Promise.all([
        this.db.pool().query<RowDataPacket[]>(sql('spell.list')),
        this.db.pool().query<RowDataPacket[]>(sql('spell.crafted_items'))
      ])
      const itemOf = new Map(crafted.map((r) => [num(r.id), num(r.item)]))
      return rows.map((r) => ({
        entry: num(r.id),
        name: String(r.spell_name_enus ?? ''),
        rank: String(r.spell_subtext_enus ?? ''),
        effects: [num(r.effect_1), num(r.effect_2), num(r.effect_3)],
        auras: [num(r.effect_apply_aura_name_1), num(r.effect_apply_aura_name_2), num(r.effect_apply_aura_name_3)],
        family: num(r.spell_class_set),
        icon: num(r.spell_icon_id),
        item: itemOf.get(num(r.id)) ?? 0
      }))
    } catch (err) {
      throw this.friendly(err)
    }
  }

  override async load(id: number, conn?: Parameters<SingleTableRepository<SpellListItem>['load']>[1]) {
    try {
      return await super.load(id, conn)
    } catch (err) {
      throw this.friendly(err)
    }
  }

  override async nextEntry(): Promise<number> {
    try {
      return await super.nextEntry()
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /** Spells that are recipes of a skill: the Delete dialog says so. */
  async usage(id: number): Promise<SpellUsage> {
    return { recipes: await readNumber(this.db.pool(), sql('spell.count_recipes'), [id]) }
  }

  /** The rows of the small tables that the dropdowns and the description tags use. */
  async lists(): Promise<SpellLists> {
    const pool = this.db.pool()
    const query = async (name: Parameters<typeof sql>[0]): Promise<RowDataPacket[]> => {
      try {
        return (await pool.query<RowDataPacket[]>(sql(name)))[0]
      } catch (err) {
        // A table that isn't imported just leaves its list empty: the field is still a number.
        if (notImported(err)) return []
        throw err
      }
    }
    const [castTimes, durations, ranges, radii, focus] = await Promise.all([
      query('spell.cast_times'),
      query('spell.durations'),
      query('spell.ranges'),
      query('spell.radii'),
      query('spell.focus_objects')
    ])
    const durationMs: Record<number, number> = {}
    const radiusYards: Record<number, number> = {}
    const rangeYards: Record<number, number> = {}
    const lists: SpellLists = {
      castTimes: castTimes.map((r): Option => {
        const ms = num(r.time)
        const extra = num(r.time_per_level)
          ? ` (${num(r.time_per_level) > 0 ? '+' : ''}${seconds(num(r.time_per_level))} per level)`
          : ''
        return { value: num(r.id), label: `${ms === 0 ? 'Instant' : seconds(ms)}${extra}` }
      }),
      durations: durations.map((r): Option => {
        const base = r.base_duration === null ? 0 : num(r.base_duration)
        // -1 (stored unsigned) is "until cancelled".
        const infinite = base >= 2 ** 31
        if (!infinite) durationMs[num(r.id)] = base
        return { value: num(r.id), label: infinite ? 'Until cancelled' : base === 0 ? 'None' : seconds(base) }
      }),
      ranges: ranges.map((r): Option => {
        const max = +floatBits(r.max_range_hostile).toFixed(2)
        const min = +floatBits(r.min_range_hostile).toFixed(2)
        rangeYards[num(r.id)] = max
        return { value: num(r.id), label: `${r.name || `Range ${r.id}`} (${min ? `${min}–` : ''}${max} yd)` }
      }),
      radii: radii.map((r): Option => {
        radiusYards[num(r.id)] = Number(r.radius)
        return { value: num(r.id), label: `${+Number(r.radius).toFixed(2)} yd` }
      }),
      focusObjects: focus.map((r): Option => ({ value: num(r.id), label: String(r.name || `Object ${r.id}`) })),
      durationMs,
      radiusYards,
      rangeYards
    }
    return lists
  }

  /** Every SpellIcon.dbc row with its texture's name. */
  async icons(): Promise<SpellIconItem[]> {
    try {
      const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('spell.icons'))
      return rows.map((r) => {
        const path = String(r.name ?? '')
        return { id: num(r.id), name: path.split(/[\\/]/).pop() ?? '', path }
      })
    } catch (err) {
      throw this.friendly(err)
    }
  }

  private friendly(err: unknown): unknown {
    const db = this.settings.section('mysql').dbcDatabase
    return askToImport(err, `There is no spell table in the ${db} database. Import Spell.dbc on the DBC page first.`)
  }
}
