import { GO_DATA } from '@shared/gameobject/enums'
import { gameobjectTemplate, gameobjectTemplateAddon, type GameObjectRecord } from '@shared/gameobject/tables'
import { asNumber, validateRow } from '@shared/schema'
import { tabOfColumn, type EditorIssue } from '../../components/record/record-editor'
import { GAMEOBJECT_TABS, typeLabel } from './layout'
import { GAMEOBJECT_TYPE_QUESTGIVER } from '@shared/quest/tables'
import { GAMEOBJECT_NOT_GIVER } from './layout'

const tabOf = (column: string): string => (/^Data\d+$/.test(column) ? 'data' : tabOfColumn(GAMEOBJECT_TABS, column))

/** Types that can drop money (ObjectMgr::LoadGameObjectTemplateAddons). */
const LOOTABLE = new Set([3, 25])

/**
 * Errors block saving; warnings are what ObjectMgr::LoadGameObjectTemplate and
 * LoadGameObjectTemplateAddons log at startup, or what looks wrong.
 */
export function findIssues(record: GameObjectRecord): EditorIssue[] {
  const questIssues: EditorIssue[] =
    (record.questStarts.length || record.questEnds.length) &&
    asNumber(record.template.type) !== GAMEOBJECT_TYPE_QUESTGIVER
      ? [{ level: 'warning', message: GAMEOBJECT_NOT_GIVER, tab: 'general', key: 't:type' }]
      : []
  return [...findTemplateIssues(record), ...questIssues]
}

function findTemplateIssues(record: GameObjectRecord): EditorIssue[] {
  const issues: EditorIssue[] = []
  const t = record.template
  const type = asNumber(t.type)

  for (const [column, message] of Object.entries(validateRow(gameobjectTemplate, t)))
    issues.push({ level: 'error', message, tab: tabOf(column), key: `t:${column}` })
  if (typeof t.name === 'string' && !t.name.trim())
    issues.push({ level: 'error', message: 'Name is required.', tab: 'general', key: 't:name' })
  if (asNumber(t.size) <= 0)
    issues.push({
      level: 'warning',
      message: 'Size should be above 0 (1 = normal size).',
      tab: 'general',
      key: 't:size'
    })
  if (t.AIName && t.ScriptName)
    issues.push({
      level: 'warning',
      message: 'Both AI and script name are set; the script name wins.',
      tab: 'general',
      key: 't:ScriptName'
    })

  const fields = GO_DATA[type] ?? []
  for (const d of fields) {
    const key = `t:Data${d.n}`
    const value = asNumber(t[`Data${d.n}`])
    if (d.check === 'bool' && (value < 0 || value > 1))
      issues.push({
        level: 'warning',
        message: `${d.label} (Data${d.n}) should be 0 or 1; the server logs an error.`,
        tab: 'data',
        key
      })
    if (d.check === 'chairHeight' && (value < 0 || value > 2))
      issues.push({
        level: 'warning',
        message: `${d.label} (Data${d.n}) must be 0–2; the server sets it to 0.`,
        tab: 'data',
        key
      })
    if (d.check === 'spell' && value === 0)
      issues.push({
        level: 'warning',
        message: `A ${typeLabel(type)} needs a spell (Data${d.n}); the server logs an error.`,
        tab: 'data',
        key
      })
  }
  const defined = new Set(fields.map((d) => d.n))
  for (let n = 0; n < 24; n++) {
    if (!defined.has(n) && asNumber(t[`Data${n}`]) !== 0)
      issues.push({
        level: 'warning',
        message: `Data${n} is set but a ${typeLabel(type)} doesn’t use it.`,
        tab: 'data',
        key: `t:Data${n}`
      })
  }

  const a = record.addon
  if (a) {
    for (const [column, message] of Object.entries(validateRow(gameobjectTemplateAddon, a)))
      issues.push({ level: 'error', message: `Addon: ${message}`, tab: 'addon', key: `a:${column}` })
    if (asNumber(a.mingold) > asNumber(a.maxgold))
      issues.push({ level: 'error', message: 'Min money is higher than max money.', tab: 'addon', key: 'a:mingold' })
    if (asNumber(a.maxgold) > 0 && !LOOTABLE.has(type))
      issues.push({
        level: 'warning',
        message: 'Only chests and fishing holes drop money; the server logs an error.',
        tab: 'addon',
        key: 'a:maxgold'
      })
  }
  return issues
}
