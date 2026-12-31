import {
  faComments,
  faEraser,
  faPlus,
  faTriangleExclamation,
  faWandMagicSparkles
} from '@fortawesome/free-solid-svg-icons'
import { LANGUAGE } from '@shared/languages'
import {
  NPC_TEXT_OPTIONS,
  npcText,
  optionColumns,
  type BroadcastTextInfo,
  type NpcTextListItem,
  type NpcTextRecord
} from '@shared/npc-text/tables'
import { asNumber, asText, fieldOf, validateRow, type Row } from '@shared/schema'
import type { EditorContext, EditorIssue } from '../../components/record/record-editor'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import type { OtherTabContext } from './index'
import { plural } from '@shared/text'

/** $B is a line break in gossip texts. */
const oneLine = (text: string): string => text.replace(/\$B/gi, ' ').replace(/\s+/g, ' ').trim()

const menusText = (n: number): string =>
  n === 0 ? 'Not shown by any gossip menu' : `Shown by ${plural(n, 'gossip menu')}`

/** An option is in use when any of its columns differs from the default. */
function optionUsed(row: Row, i: number): boolean {
  return optionColumns(i).some((column) => {
    const value = row[column]
    return fieldOf(npcText, column).type === 'text' ? asText(value) !== '' : asNumber(value) !== 0
  })
}

// ── Broadcast texts ──────────────────────────────────────────────

/** broadcast_text rows already read (null = doesn't exist), shared by every NPC text. */
const broadcasts = new Map<number, BroadcastTextInfo | null>()
const pending = new Set<number>()

/** Reads the broadcast texts the row uses that aren't known yet; calls back when some arrived. */
function loadBroadcasts(row: Row, loaded: () => void): void {
  const ids = Array.from({ length: NPC_TEXT_OPTIONS }, (_, i) => asNumber(row[`BroadcastTextID${i}`])).filter(
    (id) => id > 0 && !broadcasts.has(id) && !pending.has(id)
  )
  if (!ids.length) return
  ids.forEach((id) => pending.add(id))
  void window.api.npcText
    .broadcastTexts(ids)
    .then((found) => {
      for (const id of ids) broadcasts.set(id, found.find((b) => b.id === id) ?? null)
      loaded()
    })
    .catch(() => {})
    .finally(() => ids.forEach((id) => pending.delete(id)))
}

/** The first text of the row (or of its broadcast text, if already read), for the header and the list. */
function firstText(row: Row): string {
  for (let i = 0; i < NPC_TEXT_OPTIONS; i++) {
    const text = asText(row[`text${i}_0`]) || asText(row[`text${i}_1`])
    if (text) return text
    const b = broadcasts.get(asNumber(row[`BroadcastTextID${i}`]))
    if (b && (b.text || b.text1)) return b.text || b.text1
  }
  return ''
}

// ── Checks ───────────────────────────────────────────────────────

const LANGUAGES = new Set(LANGUAGE.map((o) => o.value))

/** Errors block saving. Warnings follow ObjectMgr::LoadGossipText and the npc_text query handler. */
function findIssues(record: NpcTextRecord): EditorIssue[] {
  const row = record.template
  const issues: EditorIssue[] = []
  const add = (level: EditorIssue['level'], column: string, message: string): void => {
    issues.push({ level, message, tab: 'texts', key: `t:${column}` })
  }
  for (const [column, message] of Object.entries(validateRow(npcText, row))) add('error', column, message)

  let anyText = false
  for (let i = 0; i < NPC_TEXT_OPTIONS; i++) {
    const option = `Option ${i + 1}`
    const id = asNumber(row[`BroadcastTextID${i}`])
    const male = asText(row[`text${i}_0`])
    const female = asText(row[`text${i}_1`])
    if (male || female || id) anyText = true
    if (id) {
      const b = broadcasts.get(id)
      if (b === null)
        add('warning', `BroadcastTextID${i}`, `${option}: broadcast text ${id} doesn't exist; the server ignores it.`)
      else if (b && (b.text !== male || b.text1 !== female))
        add(
          'warning',
          b.text !== male ? `text${i}_0` : `text${i}_1`,
          `${option}: the texts differ from broadcast text ${id}. The server logs an error at startup and shows the broadcast text.`
        )
    }
    if (!LANGUAGES.has(asNumber(row[`lang${i}`])))
      add('warning', `lang${i}`, `${option}: unknown language ${asNumber(row[`lang${i}`])}.`)
    if (asNumber(row[`Probability${i}`]) < 0) add('warning', `Probability${i}`, `${option}: probability is negative.`)
  }
  if (!anyText) add('warning', 'text0_0', 'No text in any option: the gossip window shows no text.')
  return issues
}

// ── Texts tab ────────────────────────────────────────────────────

/** Empty options shown below the used ones because Add option was pressed, per ID. */
let extraOptions = { id: 0, count: 0 }

/** One panel per option in use, plus Add option for the next empty one. */
function textsTab(ctx: EditorContext<NpcTextRecord>): Node[] {
  const row = (): Row => ctx.draft().template
  if (extraOptions.id !== ctx.entry()) extraOptions = { id: ctx.entry(), count: 0 }
  const lastUsed =
    Array.from({ length: NPC_TEXT_OPTIONS }, (_, i) => i)
      .filter((i) => optionUsed(row(), i))
      .pop() ?? -1
  const shown = Math.min(NPC_TEXT_OPTIONS, Math.max(1, lastUsed + 1 + extraOptions.count))

  const panels: HTMLElement[] = []
  const broadcastButtons: HTMLButtonElement[] = []
  const notes: { i: number; el: HTMLElement }[] = []
  for (let i = 0; i < shown; i++) {
    const clear = h(
      'button',
      { class: 'btn small ghost', title: 'Set every column of this option back to 0 / empty' },
      fa(faEraser),
      'Clear'
    )
    clear.addEventListener('click', () => {
      for (const column of optionColumns(i)) row()[column] = fieldOf(npcText, column).default
      ctx.rebuild()
    })
    const useBroadcast = h(
      'button',
      {
        class: 'btn small ghost',
        title: 'Copy the broadcast text’s male and female text and language into this option'
      },
      fa(faWandMagicSparkles),
      'Use Broadcast Text'
    )
    useBroadcast.addEventListener('click', () => {
      const b = broadcasts.get(asNumber(row()[`BroadcastTextID${i}`]))
      if (!b) return
      // An empty broadcast text matches NULL as well (the server reads NULL as ""); keep NULL then.
      for (const [column, text] of [
        [`text${i}_0`, b.text],
        [`text${i}_1`, b.text1]
      ] as const)
        if (text !== asText(row()[column])) row()[column] = text
      row()[`lang${i}`] = b.language
      ctx.rebuild()
    })
    const note = h('div', { class: 'callout warning' })
    notes.push({ i, el: note })
    const panel = ctx.section({ title: `Option ${i + 1}`, columns: optionColumns(i) }, npcText, 't', row, [
      useBroadcast,
      clear
    ])
    panel.querySelector('.panel-body')?.after(note)
    panels.push(panel)
    broadcastButtons.push(useBroadcast)
  }

  /** Shows, per option, whether its texts match its broadcast text, and enables Use broadcast text. */
  function update(): void {
    for (const { i, el } of notes) {
      const id = asNumber(row()[`BroadcastTextID${i}`])
      const b = id ? broadcasts.get(id) : undefined

      const differs = !!b && (b.text !== asText(row()[`text${i}_0`]) || b.text1 !== asText(row()[`text${i}_1`]))
      broadcastButtons[i]!.disabled = !differs
      el.hidden = !differs
      if (differs)
        el.replaceChildren(
          fa(faTriangleExclamation),
          h(
            'div',
            {},
            h('p', {}, `Broadcast text ${id} says something else; the client is shown the broadcast text:`),
            h('p', { class: 'muted' }, oneLine(b!.text || b!.text1))
          )
        )
    }
  }
  ctx.onUpdate(() => {
    loadBroadcasts(row(), () => ctx.recheck())
    update()
  })
  loadBroadcasts(row(), () => ctx.recheck())
  update()

  const add = h('button', { class: 'btn' }, fa(faPlus), 'Add Option')
  add.disabled = shown >= NPC_TEXT_OPTIONS
  add.addEventListener('click', () => {
    extraOptions.count++
    ctx.rebuild()
  })

  return [
    h(
      'p',
      { class: 'tab-intro muted' },
      'Shown at the top of a gossip window (gossip_menu.TextID). The client picks one of the options by probability. ' +
        'Apply with a worldserver restart; players may need to clear their WDB cache.'
    ),
    ...panels,
    h('div', {}, add),
    ctx.section({ title: 'Other', columns: ['VerifiedBuild'] }, npcText, 't', row)
  ]
}

// ── Page ─────────────────────────────────────────────────────────

/** The NPC text tab of the Noteworthy page. */
export function renderNpcText(root: HTMLElement, tab: OtherTabContext): PageInstance {
  const api = window.api.npcText
  return renderRecordPage<NpcTextRecord, NpcTextListItem>(root, {
    title: tab.title,
    icon: tab.icon,
    noun: 'NPC text',
    hasName: false,
    subheader: tab.subheader,
    lookupKind: 'npcText',
    savedMessage: 'Saved. Restart worldserver to apply; players may need to clear their WDB cache.',

    list: {
      index: indexOf('npcText'),
      settingsKey: 'npcTextList',
      plural: 'texts',
      placeholder: 'Filter by text or ID…',
      sorts: [entrySort('ID'), nameSort('Text'), amountSort('menus', 'Menus', (i) => i.menus)],
      matches: (t, q) => t.name.toLowerCase().includes(q),
      row: (t) => ({
        name: oneLine(t.name) || '(no text)',
        sub: menusText(t.menus),
        meta: t.menus === 0 ? [{ text: 'unused', className: 'list-rank' }] : []
      })
    },

    editor: {
      table: npcText,
      main: (r) => r.template,
      title: (r) => oneLine(firstText(r.template)) || '(no text)',
      tabs: [
        {
          id: 'texts',
          label: 'Texts',
          icon: faComments,
          render: textsTab,
          isDirty: (draft, original) => JSON.stringify(draft) !== JSON.stringify(original)
        }
      ],
      issues: findIssues,
      chips: (r) => {
        const used = Array.from({ length: NPC_TEXT_OPTIONS }, (_, i) => i).filter((i) => optionUsed(r.template, i))
        return [`${plural(used.length, 'option')}`]
      }
    },

    api: {
      load: (id) => api.load(id),
      save: (record) => api.save(record),
      changeId: (from, to) => api.changeId(from, to),
      create: (id, name, copyFrom) => api.create(id, name, copyFrom),
      nextEntry: () => api.nextEntry()
    },
    toListItem: (r) => {
      const entry = Number(r.template.ID)
      const menus =
        indexOf('npcText')
          .items()
          .find((t) => t.entry === entry)?.menus ?? 0
      return { entry, name: firstText(r.template).slice(0, 160), menus }
    },
    loadChips: async (id) => [menusText((await api.usage(id)).menus.length)],
    duplicateNote: (r) =>
      `Copies NPC text ${r.template.ID} to a new ID. Translations (npc_text_locale) are not copied.`,
    prepareDelete: async (id) => {
      const { menus } = await api.usage(id)
      return {
        details: [
          h(
            'p',
            {},
            `Delete NPC text ${id}? This removes its npc_text row and its translations (npc_text_locale). It cannot be undone.`
          ),
          menus.length
            ? h(
                'div',
                { class: 'callout warning' },
                fa(faTriangleExclamation),
                h(
                  'p',
                  {},
                  `${menusText(menus.length)} (MenuID ${menus.slice(0, 10).join(', ')}${menus.length > 10 ? '…' : ''}). Those menus will show no text.`
                )
              )
            : h('p', { class: 'muted' }, 'No gossip menu shows this text.')
        ],
        run: async () => {
          await api.delete(id)
          return `Deleted NPC text ${id}.`
        }
      }
    }
  })
}
