import { itemTemplate, type ItemRecord } from '@shared/item/tables'
import { asNumber, validateRow } from '@shared/schema'
import { tabOfColumn, type EditorIssue } from '../../components/record/record-editor'
import { ITEM_TABS } from './layout'

const BOUND_TO_ACCOUNT = 0x08000000
const HEIRLOOM = 7

/** Errors block saving; warnings are things the server will complain about or that look wrong. */
export function findItemIssues(record: ItemRecord): EditorIssue[] {
  const t = record.template
  const issues: EditorIssue[] = []
  const error = (message: string, column: string): void => {
    issues.push({ level: 'error', message, tab: tabOfColumn(ITEM_TABS, column), key: `t:${column}` })
  }
  const warning = (message: string, column: string): void => {
    issues.push({ level: 'warning', message, tab: tabOfColumn(ITEM_TABS, column), key: `t:${column}` })
  }

  for (const [column, message] of Object.entries(validateRow(itemTemplate, t))) error(message, column)
  if (typeof t.name === 'string' && !t.name.trim()) error('Name is required.', 'name')
  if (asNumber(t.RandomProperty) !== 0 && asNumber(t.RandomSuffix) !== 0)
    error('Random property and random suffix can’t both be set.', 'RandomSuffix')
  if (asNumber(t.dmg_min1) > asNumber(t.dmg_max1)) error('Min damage is higher than max damage.', 'dmg_min1')
  if (asNumber(t.dmg_min2) > asNumber(t.dmg_max2))
    error('Bonus min damage is higher than bonus max damage.', 'dmg_min2')
  if (asNumber(t.minMoneyLoot) > asNumber(t.maxMoneyLoot)) error('Min money is higher than max money.', 'minMoneyLoot')

  if (asNumber(t.displayid) === 0) warning('No display: the item has no icon or model.', 'displayid')
  const usedStats = Array.from({ length: 10 }, (_, i) => i + 1).filter((i) => asNumber(t[`stat_value${i}`]) !== 0)
  const lastUsed = usedStats.length ? Math.max(...usedStats) : 0
  if (t.StatsCount !== undefined && asNumber(t.StatsCount) < lastUsed)
    warning(
      `Stats used is ${asNumber(t.StatsCount)}, but stat slot ${lastUsed} has a value; set it to at least ${lastUsed}.`,
      'StatsCount'
    )
  const accountFlag = (asNumber(t.Flags) & BOUND_TO_ACCOUNT) !== 0
  if (asNumber(t.Quality) === HEIRLOOM && !accountFlag)
    warning('Heirloom quality also needs the "Bound to account" flag.', 'Flags')
  if (accountFlag && asNumber(t.Quality) !== HEIRLOOM) warning('"Bound to account" needs Heirloom quality.', 'Quality')

  return issues
}
