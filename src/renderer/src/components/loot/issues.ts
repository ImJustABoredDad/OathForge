import { lootKeyOf, lootRowKey, lootTemplate, type LootTableId } from '@shared/loot/tables'
import { asNumber, validateRow, type Row } from '@shared/schema'
import type { EditorIssue } from '../record/record-editor'

/** The client shows at most this many non-quest items in one loot window. */
const CLIENT_ITEM_LIMIT = 16

export interface LootIssueOptions {
  /** Tab the issues point at (default 'rows'). */
  tab?: string
  /** No rows is fine (a loot box may hold only money). */
  allowEmpty?: boolean
}

/**
 * Errors are rows the server skips when it loads loot (LootStoreItem::IsValid in
 * LootMgr.cpp) or that can't be saved; warnings are what it logs but still loads.
 */
export function findLootIssues(
  record: { entry: number; rows: Row[] },
  table: LootTableId,
  { tab = 'rows', allowEmpty = false }: LootIssueOptions = {}
): EditorIssue[] {
  const issues: EditorIssue[] = []
  const add = (level: EditorIssue['level'], message: string, index?: number, column?: string): void => {
    issues.push({
      level,
      message,
      tab,
      key: index !== undefined && column ? `r:${index}:${column}` : undefined
    })
  }

  if (record.rows.length === 0 && !allowEmpty) add('error', 'No rows yet. Add at least one row, then Save.')

  const items = new Map<string, number>()
  const unique = lootRowKey(table).join(' + ')
  record.rows.forEach((row, i) => {
    const n = i + 1
    for (const [column, message] of Object.entries(validateRow(lootTemplate, { ...row, Entry: record.entry || 1 })))
      add('error', `Row ${n}: ${message}`, i, column)

    const item = asNumber(row.Item)
    const reference = asNumber(row.Reference)
    const chance = asNumber(row.Chance)
    const key = lootKeyOf(table, row)
    if (items.has(key))
      add(
        'error',
        `Row ${n}: Item ${item} is already used in row ${items.get(key)! + 1}; ${unique} must be unique.`,
        i,
        'Item'
      )
    items.set(key, i)

    if (asNumber(row.MinCount) === 0)
      add('error', `Row ${n}: Min must be at least 1 (the server skips the row).`, i, 'MinCount')
    if (asNumber(row.GroupId) >= 128)
      add('error', `Row ${n}: Group must be below 128 (the server skips the row).`, i, 'GroupId')
    if (asNumber(row.LootMode) === 0) add('warning', `Row ${n}: Loot mode 0 never drops.`, i, 'LootMode')

    if (reference === 0) {
      if (item === 0) add('error', `Row ${n}: pick an item, or set a reference.`, i, 'Item')
      if (chance === 0 && asNumber(row.GroupId) === 0)
        add('error', `Row ${n}: chance 0 only works inside a group (the server skips the row).`, i, 'Chance')
      if (chance < 0 || (chance !== 0 && chance < 0.000001))
        add('error', `Row ${n}: chance must be above 0 (the server skips the row).`, i, 'Chance')
      if (asNumber(row.MaxCount) < asNumber(row.MinCount))
        add('error', `Row ${n}: Max is lower than Min (the server skips the row).`, i, 'MaxCount')
    } else {
      if (chance === 0)
        add('error', `Row ${n}: a reference needs a chance above 0 (the server skips the row).`, i, 'Chance')
      if (asNumber(row.QuestRequired))
        add('warning', `Row ${n}: Quest is ignored on reference rows.`, i, 'QuestRequired')
      if (table === 'reference' && reference === record.entry)
        add('error', `Row ${n}: a reference to itself crashes the server.`, i, 'Reference')
    }
  })

  for (const group of groupsOf(record.rows)) {
    if (group.explicit > 100)
      add(
        'warning',
        `Group ${group.id}: chances add up to ${round(group.explicit)}%; above 100% some items can never drop.`
      )
    else if (group.equal > 0 && group.explicit >= 100)
      add('warning', `Group ${group.id}: chances already reach 100%, so its chance-0 items never drop.`)
  }

  const possible =
    record.rows.filter((r) => asNumber(r.Reference) === 0 && asNumber(r.GroupId) === 0 && !asNumber(r.QuestRequired))
      .length + groupsOf(record.rows.filter((r) => !asNumber(r.QuestRequired))).length
  if (possible > CLIENT_ITEM_LIMIT)
    add(
      'warning',
      `Up to ${possible} non-quest items can drop at once; the loot window shows at most ${CLIENT_ITEM_LIMIT}. Use groups.`
    )

  return issues
}

export interface GroupInfo {
  id: number
  /** Sum of the explicit (non-zero) chances of the group's items. */
  explicit: number
  /** How many items have chance 0 (they share what is left). */
  equal: number
  items: number
}

/** Groups (GroupId > 0) of item rows; references don't count towards group chances. */
export function groupsOf(rows: Row[]): GroupInfo[] {
  const groups = new Map<number, GroupInfo>()
  for (const row of rows) {
    const id = asNumber(row.GroupId)
    if (id === 0 || asNumber(row.Reference) !== 0) continue
    const group = groups.get(id) ?? { id, explicit: 0, equal: 0, items: 0 }
    const chance = asNumber(row.Chance)
    if (chance === 0) group.equal++
    else group.explicit += Math.abs(chance)
    group.items++
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => a.id - b.id)
}

export const round = (n: number): number => Math.round(n * 1000) / 1000
