import type { RowDataPacket } from 'mysql2/promise'
import type { GameEvent } from '@shared/world'
import type { DbcFile } from '../dbc/reader'

/**
 * Which game events (holidays, Darkmoon Faire, fishing contests…) the world server has running
 * at a moment, worked out as TrinityCore's GameEventMgr does: CheckOneGameEvent, with the start,
 * length and occurrence of holiday events taken from Holidays.dbc (SetHolidayEventTime), whose
 * dates the world database's holiday_dates may replace.
 *
 * Not known here: events a GM started or stopped by hand, and the saved progress of world events
 * (characters.game_event_save); those use the world database's state.
 */

/** game_event.world_event (GameEventState). */
const enum State {
  Normal = 0,
  WorldInactive = 1,
  WorldConditions = 2,
  WorldNextPhase = 3,
  WorldFinished = 4,
  Internal = 5
}

const MINUTE = 60
const HOUR = 3600
/** Holidays.dbc (3.3.5): field positions. */
const HOLIDAY_DURATION = 1
const HOLIDAY_DATE = 11
const HOLIDAY_LOOPING = 38
const HOLIDAY_FILTER = 53
const MAX_DURATIONS = 10
const MAX_DATES = 26

interface Holiday {
  durations: number[]
  dates: number[]
  looping: boolean
  filter: number
}

interface EventTimes {
  start: number
  end: number
  /** Minutes. */
  occurence: number
  length: number
}

/** Reads a holiday from Holidays.dbc, with its holiday_dates rows applied. */
function readHoliday(dbc: DbcFile, record: number, overrides: RowDataPacket[]): Holiday {
  const durations = Array.from({ length: MAX_DURATIONS }, (_, i) => dbc.uint(record, HOLIDAY_DURATION + i))
  const dates = Array.from({ length: MAX_DATES }, (_, i) => dbc.uint(record, HOLIDAY_DATE + i))
  for (const o of overrides) {
    const dateId = Number(o.date_id)
    if (dateId >= MAX_DATES) continue
    dates[dateId] = Number(o.date_value) >>> 0
    if (Number(o.holiday_duration)) durations[0] = Number(o.holiday_duration)
  }
  return {
    durations,
    dates,
    looping: dbc.uint(record, HOLIDAY_LOOPING) !== 0,
    filter: dbc.uint(record, HOLIDAY_FILTER) | 0
  }
}

/** A packed holiday date (the client's time format) as local time, seconds; `year` replaces its own. */
function holidayDate(date: number, year?: number): number {
  return (
    new Date(
      year ?? 2000 + ((date >>> 24) & 0x1f),
      (date >>> 20) & 0xf,
      ((date >>> 14) & 0x3f) + 1,
      (date >>> 6) & 0x1f,
      date & 0x3f
    ).getTime() / 1000
  )
}

/** GameEventMgr::SetHolidayEventTime: the event's length, occurrence and next start from its holiday. */
function applyHoliday(event: EventTimes, stage: number, holiday: Holiday, now: number): void {
  if (!stage || !holiday.dates[0] || !holiday.durations[0]) return
  const index = stage - 1
  event.length = (holiday.durations[index]! * HOUR) / MINUTE
  let stageOffset = 0
  for (let i = 0; i < index; i++) stageOffset += holiday.durations[i]! * HOUR

  if (holiday.filter === -1) event.occurence = (365 * 24 * HOUR) / MINUTE
  else if (holiday.filter === 0) event.occurence = (7 * 24 * HOUR) / MINUTE
  if (holiday.looping) {
    event.occurence = 0
    for (let i = 0; i < MAX_DURATIONS && holiday.durations[i]; i++)
      event.occurence += (holiday.durations[i]! * HOUR) / MINUTE
  }

  const singleDate = ((holiday.dates[0] >>> 24) & 0x1f) === 31
  const thisYear = new Date(now * 1000).getFullYear()
  for (let i = 0; i < MAX_DATES && holiday.dates[i]; i++) {
    const date = holiday.dates[i]!
    // A yearly date: first last year's (it may still be running over New Year).
    const start = holidayDate(date, singleDate ? thisYear - 1 : undefined)
    if (now < start + event.length * MINUTE) {
      event.start = start + stageOffset
      return
    }
    if (singleDate) {
      event.start = holidayDate(date, thisYear) + stageOffset
      return
    }
  }
}

/** GameEventMgr::CheckOneGameEvent for a normal event. */
function running(event: EventTimes, now: number): boolean {
  if (event.occurence <= 0) return false
  return (
    event.start < now && now < event.end && (now - event.start) % (event.occurence * MINUTE) < event.length * MINUTE
  )
}

/**
 * Every game event and whether it runs at `now` (seconds). `holidays` is Holidays.dbc, or null
 * when the client's files can't be read (holiday events then use their game_event times).
 */
export function gameEventStates(
  events: RowDataPacket[],
  holidayDates: RowDataPacket[],
  holidays: DbcFile | null,
  now = Date.now() / 1000
): GameEvent[] {
  return events.map((row) => {
    const entry = Number(row.eventEntry)
    const state = Number(row.world_event) as State
    const name = String(row.description ?? '').trim() || `Event ${entry}`
    const times: EventTimes = {
      start: Number(row.start) || 0,
      end: Number(row.end) || 0,
      occurence: Number(row.occurence),
      length: Number(row.length)
    }
    let active: boolean
    switch (state) {
      case State.WorldConditions:
      case State.WorldNextPhase:
        active = true
        break
      case State.WorldInactive:
      case State.WorldFinished:
      case State.Internal:
        active = false
        break
      default: {
        // Length 0: the server won't load it.
        if (!times.length) {
          active = false
          break
        }
        const holidayId = Number(row.holiday)
        const record = holidayId && holidays ? findRecord(holidays, holidayId) : undefined
        if (holidays && record !== undefined) {
          const overrides = holidayDates.filter((d) => Number(d.id) === holidayId)
          applyHoliday(times, Number(row.holidayStage), readHoliday(holidays, record, overrides), now)
        }
        active = running(times, now)
      }
    }
    return { entry, name, active }
  })
}

/** The record of an id in a DBC file (field 0), or undefined. */
function findRecord(dbc: DbcFile, id: number): number | undefined {
  for (let r = 0; r < dbc.records; r++) if (dbc.uint(r, 0) === id) return r
  return undefined
}
