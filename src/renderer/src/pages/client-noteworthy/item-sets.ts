import {
  faLanguage,
  faLayerGroup,
  faPlus,
  faTrash,
  faWandMagicSparkles,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import type { ItemCard } from '@shared/lookups'
import type { SpellText } from '@shared/model'
import { asNumber, validateRow, type Row } from '@shared/schema'
import {
  bonusSlots,
  describeItemSet,
  itemSetErrors,
  itemSetTable,
  memberColumns,
  setMembers,
  setNameColumns,
  type ItemSetListItem,
  type ItemSetRecord
} from '@shared/item/set-tables'
import { plural } from '@shared/text'
import { dbcExport } from '../../components/dbc-export'
import { itemCards, itemCardView } from '../../components/item-card'
import { openMultiPicker } from '../../components/picker'
import type { RecordPreview } from '../../components/preview/preview-panel'
import type { EditorContext, EditorIssue } from '../../components/record/record-editor'
import { createRecordIndex } from '../../components/record/record-index'
import { entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { drawSpellIcon } from '../../components/spell-icon'
import { toast } from '../../components/toast'
import { debounce, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { resolveLookup } from '../../lib/lookup-cache'
import type { PageInstance } from '../index'
import type { NoteworthyTabContext } from './index'

const MAX_PIECES = memberColumns.length
const MAX_BONUSES = bonusSlots.length

// ── Data the tabs show besides the row ─────────────────────────────

/** Spell names and descriptions (the client's Spell.dbc) and icons, by id; cached for the page. */
const spellTexts = new Map<number, Promise<{ text: SpellText | null; icon: string | null }>>()

function spellInfo(id: number): Promise<{ text: SpellText | null; icon: string | null }> {
  let hit = spellTexts.get(id)
  if (!hit) {
    hit = Promise.all([
      window.api.client
        .itemTooltip({ displayId: 0, spells: [id], itemSet: 0 })
        .then((info) => ('unavailable' in info ? null : (info.spells[id] ?? null)))
        .catch(() => null),
      window.api.lookups
        .search('spell', String(id))
        .then((found) => found.find((r) => Number(r.id) === id)?.icon ?? null)
        .catch(() => null)
    ]).then(([text, icon]) => ({ text, icon }))
    spellTexts.set(id, hit)
  }
  return hit
}

/** Writes the pieces back into item_1… in order, with the empty columns at the end. */
function writeMembers(row: Row, members: number[]): void {
  memberColumns.forEach((column, index) => {
    row[column] = members[index] ?? 0
  })
}

const panel = (title: string, icon: IconDefinition, count: string, actions: Node[], ...body: Node[]): HTMLElement =>
  h(
    'section',
    { class: 'panel' },
    h(
      'header',
      { class: 'panel-header' },
      fa(icon),
      h('h2', {}, title),
      h('span', { class: 'muted' }, count),
      h('span', { class: 'spacer' }),
      ...actions
    ),
    ...body
  )

// ── Pieces tab ─────────────────────────────────────────────────────

function piecesTab(ctx: EditorContext<ItemSetRecord>): Node[] {
  const row = (): Row => ctx.draft().template
  const setId = ctx.entry()
  const members = setMembers(row())
  const original = new Set(setMembers(ctx.original().template))

  const add = h('button', { class: 'btn small' }, fa(faPlus), 'Add Items')
  add.disabled = members.length >= MAX_PIECES
  add.title = add.disabled ? `A set can have at most ${MAX_PIECES} pieces.` : 'Pick items, or paste a list of ids'
  add.addEventListener('click', async () => {
    const have = new Set(setMembers(row()))
    const picked = await openMultiPicker('lootItem', { have: (id) => have.has(Number(id)), noun: 'pieces' })
    if (!picked?.length) return
    const wanted = [...new Set(picked.map((item) => Number(item.id)))].filter((id) => !have.has(id))
    const room = MAX_PIECES - have.size
    if (wanted.length > room) toast(`Only ${plural(room, 'more piece')} fit; the rest were left out.`, 'error')
    writeMembers(row(), [...have, ...wanted.slice(0, room)])
    ctx.rebuild()
  })

  const list = h('div', { class: 'iset-piece-list' })
  const strayPanel = h('div')
  if (!members.length)
    list.append(h('p', { class: 'muted iset-empty' }, 'No pieces yet. Add the items that make up the set.'))

  const remove = (entry: number): void => {
    writeMembers(
      row(),
      setMembers(row()).filter((id) => id !== entry)
    )
    ctx.rebuild()
  }

  const rows = members.map((entry) => {
    const status = h('span', { class: 'iset-piece-status muted' })
    const card = h('span', { class: 'iset-piece-card' }, itemCardView(entry, undefined))
    const del = h('button', { class: 'icon-btn small', title: 'Remove this piece' }, fa(faTrash))
    del.addEventListener('click', () => remove(entry))
    list.append(h('div', { class: 'iset-piece' }, card, status, del))
    return { entry, card, status }
  })

  // Names, icons and item_template.itemset of the pieces, and items set to this set that aren't pieces.
  void Promise.all([itemCards(members), window.api.itemSets.assigned(setId).catch(() => [] as number[])]).then(
    async ([cards, assigned]) => {
      for (const { entry, card, status } of rows) {
        const item = cards.get(entry)
        card.replaceChildren(itemCardView(entry, item))
        const [text, kind] = pieceStatus(item, setId, original.has(entry))
        status.textContent = text
        status.className = `iset-piece-status ${kind}`
      }
      const stray = assigned.filter((entry) => !members.includes(entry))
      if (stray.length) strayPanel.replaceChildren(strayItems(ctx, stray, await itemCards(stray)))
    }
  )

  return [
    ctx.section({ title: 'Name', columns: ['name_enus'] }, itemSetTable, 't', row),
    panel('Set Pieces', faLayerGroup, `${members.length} of ${MAX_PIECES}`, [add], list),
    strayPanel,
    h(
      'p',
      { class: 'muted' },
      'The server counts an equipped item toward the set by its item set in item_template; ItemSet.dbc lists the pieces for the client’s tooltip. Save keeps both the same: pieces get this set in item_template, removed pieces lose it.'
    )
  ]
}

/** What Save does to a piece's item_template.itemset, or what stops it. */
function pieceStatus(item: ItemCard | undefined, setId: number, saved: boolean): [string, string] {
  if (!item) return saved ? ['Client-only item', 'muted'] : ['Not in item_template', 'error']
  if (item.itemSet === setId) return ['In this set', 'ok']
  if (item.itemSet) return [`In item set ${item.itemSet}: remove it there first`, 'error']
  return ['Gets this set when you save', 'pending']
}

/** Items whose item_template.itemset is this set but that aren't pieces: the server counts them, the tooltip doesn't list them. */
function strayItems(ctx: EditorContext<ItemSetRecord>, stray: number[], cards: Map<number, ItemCard>): HTMLElement {
  const addAll = h('button', { class: 'btn small' }, fa(faPlus), 'Add All as Pieces')
  const addPieces = (entries: number[]): void => {
    const members = setMembers(ctx.draft().template)
    const room = MAX_PIECES - members.length
    if (!room) {
      toast(`A set can have at most ${MAX_PIECES} pieces.`, 'error')
      return
    }
    writeMembers(ctx.draft().template, [...members, ...entries.filter((e) => !members.includes(e)).slice(0, room)])
    ctx.rebuild()
  }
  addAll.addEventListener('click', () => addPieces(stray))
  return panel(
    'Other Items in This Set',
    faLayerGroup,
    plural(stray.length, 'item'),
    stray.length > 1 ? [addAll] : [],
    h(
      'p',
      { class: 'panel-note muted' },
      'These items have this set in item_template, so the server counts them toward its bonuses, but the set’s tooltip doesn’t list them (often heroic or other versions of the pieces).'
    ),
    h(
      'div',
      { class: 'iset-piece-list' },
      ...stray.map((entry) => {
        const button = h('button', { class: 'btn small ghost' }, fa(faPlus), 'Add as Piece')
        button.addEventListener('click', () => addPieces([entry]))
        return h(
          'div',
          { class: 'iset-piece' },
          h('span', { class: 'iset-piece-card' }, itemCardView(entry, cards.get(entry))),
          h('span'),
          button
        )
      })
    )
  )
}

// ── Bonuses tab ────────────────────────────────────────────────────

function bonusesTab(ctx: EditorContext<ItemSetRecord>): Node[] {
  const row = (): Row => ctx.draft().template
  const used = bonusSlots.filter(({ spell, pieces }) => asNumber(row()[spell]) || asNumber(row()[pieces]))
  // Lowest threshold first, as the tooltip lists them; empty new ones last.
  used.sort((a, b) => (asNumber(row()[a.pieces]) || 99) - (asNumber(row()[b.pieces]) || 99))

  const add = h('button', { class: 'btn small' }, fa(faPlus), 'Add Bonus')
  add.disabled = used.length >= MAX_BONUSES
  add.title = add.disabled ? `A set can have at most ${MAX_BONUSES} bonuses.` : ''
  add.addEventListener('click', () => {
    const free = bonusSlots.find(({ spell, pieces }) => !asNumber(row()[spell]) && !asNumber(row()[pieces]))
    if (!free) return
    const highest = Math.max(1, ...bonusSlots.map(({ pieces }) => asNumber(row()[pieces])))
    row()[free.pieces] = Math.min(MAX_PIECES, highest + 1)
    ctx.rebuild()
  })

  const lines = used.map(({ spell, pieces }) => {
    const icon = h('canvas', { class: 'iset-bonus-icon', width: '32', height: '32' })
    const text = h('div', { class: 'iset-bonus-text muted' })
    const del = h('button', { class: 'icon-btn small', title: 'Remove this bonus' }, fa(faTrash))
    del.addEventListener('click', () => {
      row()[spell] = 0
      row()[pieces] = 0
      ctx.rebuild()
    })
    let shown = -1
    const describe = async (): Promise<void> => {
      const id = asNumber(row()[spell])
      if (id === shown) return
      shown = id
      if (!id) {
        text.textContent = 'Choose the spell the set casts on its wearer.'
        void drawSpellIcon(icon, undefined)
        return
      }
      const info = await spellInfo(id)
      if (shown !== id) return
      text.textContent = info.text ? info.text.text || info.text.name : 'Not in the client’s Spell.dbc.'
      void drawSpellIcon(icon, info.icon ? { id: 0, name: '', path: info.icon } : undefined)
    }
    const later = debounce(() => void describe(), 200)
    ctx.onUpdate(later)
    void describe()
    return h(
      'div',
      { class: 'iset-bonus' },
      h(
        'label',
        { class: 'iset-bonus-pieces' },
        h('span', { class: 'muted' }, 'Pieces'),
        ctx.field(itemSetTable, 't', pieces, row, { compact: true }).el
      ),
      icon,
      h('div', { class: 'iset-bonus-main' }, ctx.field(itemSetTable, 't', spell, row, { compact: true }).el, text),
      del
    )
  })

  return [
    panel(
      'Set Bonuses',
      faWandMagicSparkles,
      `${used.length} of ${MAX_BONUSES}`,
      [add],
      h(
        'div',
        { class: 'iset-bonus-list' },
        ...(lines.length
          ? lines
          : [
              h(
                'p',
                { class: 'muted iset-empty' },
                'No bonuses yet. Add one for each number of pieces that gives something.'
              )
            ])
      )
    ),
    ctx.section({ title: 'Skill Requirement', columns: ['req_skill_id', 'req_skill_rank'] }, itemSetTable, 't', row),
    h(
      'p',
      { class: 'muted' },
      'While enough pieces are worn, the server casts each bonus spell on the wearer, so use spells that apply a passive aura. Without the skill rank, the set gives no bonuses.'
    )
  ]
}

// ── Checks ─────────────────────────────────────────────────────────

function issues({ template }: ItemSetRecord): EditorIssue[] {
  const errors = [...Object.entries(validateRow(itemSetTable, template)), ...itemSetErrors(template)]
  const tabOf = (field: string): string =>
    field.startsWith('effect_') || field.startsWith('req_skill_')
      ? 'bonuses'
      : field.startsWith('name_') && field !== 'name_enus'
        ? 'translations'
        : 'pieces'
  const result = errors.map(([column, message]): EditorIssue => ({
    level: 'error',
    tab: tabOf(column),
    key: 't:' + column,
    message
  }))
  const pieces = setMembers(template).length
  for (const { spell, pieces: threshold } of bonusSlots) {
    const needed = asNumber(template[threshold])
    if (!asNumber(template[spell])) continue
    if (needed > pieces)
      result.push({
        level: 'warning',
        tab: 'bonuses',
        key: 't:' + threshold,
        message: `A bonus needs ${needed} pieces, but the set has ${plural(pieces, 'piece')}.`
      })
  }
  return result
}

// ── In-game preview ────────────────────────────────────────────────

/** The set as an item tooltip lists it: name (0/n), the pieces and the bonuses. */
function setPreview(): RecordPreview<ItemSetRecord> {
  const tooltip = h('div', { class: 'game-tooltip' })
  const el = h(
    'aside',
    { class: 'preview-pane' },
    h(
      'div',
      { class: 'preview-tooltip iset-preview' },
      h('div', { class: 'preview-caption muted' }, 'As an item tooltip shows the set'),
      tooltip
    )
  )
  let version = 0
  const draw = debounce(async (record: ItemSetRecord | null) => {
    const mine = ++version
    if (!record) {
      tooltip.replaceChildren()
      return
    }
    const t = record.template
    const members = setMembers(t)
    const bonuses = bonusSlots
      .map(({ spell, pieces }) => ({ spell: asNumber(t[spell]), pieces: asNumber(t[pieces]) }))
      .filter((b) => b.spell)
      .sort((a, b) => a.pieces - b.pieces)
    const [cards, texts, skill] = await Promise.all([
      itemCards(members),
      Promise.all(bonuses.map((b) => spellInfo(b.spell))),
      asNumber(t.req_skill_id) ? resolveLookup('skill', asNumber(t.req_skill_id)) : null
    ])
    if (mine !== version) return
    const line = (cls: string, text: string): HTMLElement => h('div', { class: `tt-line ${cls}` }, text)
    tooltip.replaceChildren(
      line('tt-yellow', `${describeItemSet(t).name} (0/${members.length})`),
      ...members.map((entry) => line('tt-grey tt-indent', cards.get(entry)?.name || `Item ${entry}`)),
      ...(bonuses.length ? [h('div', { class: 'tt-gap' })] : []),
      ...bonuses.map((b, i) =>
        line('tt-grey', `(${b.pieces}) Set: ${texts[i]?.text?.text || texts[i]?.text?.name || `Spell ${b.spell}`}`)
      ),
      ...(skill
        ? [line('tt-red', `Requires ${skill.label ?? `skill ${t.req_skill_id}`} (${asNumber(t.req_skill_rank)})`)]
        : [])
    )
  }, 150)
  return { el, show: (record) => void draw(record), dispose: () => version++ }
}

// ── Page ───────────────────────────────────────────────────────────

export function renderItemSets(root: HTMLElement, tab: NoteworthyTabContext, openEntry?: number): PageInstance {
  const api = window.api.itemSets
  const exporter = dbcExport({
    tables: ['itemset'],
    files: ['ItemSet.dbc'],
    noun: 'item set',
    isDirty: () => page.isDirty?.() ?? false
  })
  const page = renderRecordPage<ItemSetRecord, ItemSetListItem>(root, {
    title: tab.title,
    icon: tab.icon,
    subheader: tab.subheader,
    noun: 'item set',
    lookupKind: 'itemSet',
    openEntry,
    entryHint: 'ItemSet.dbc ID. Items join the set through their item set in item_template.',
    headerActions: exporter.actions,
    savedMessage:
      'Saved. Export ItemSet.dbc to the client (in a patch) and the server’s dbc folder, then restart the worldserver.',
    list: {
      index: createRecordIndex(() => api.listSets()),
      settingsKey: 'itemSetList',
      plural: 'item sets',
      placeholder: 'Filter by set name or ID…',
      sorts: [entrySort('ID'), nameSort('Name')],
      matches: (set, query) => set.name.toLowerCase().includes(query),
      row: (set) => ({
        name: set.name,
        sub: set.bonuses ? plural(set.bonuses, 'bonus', 'bonuses') : 'No bonuses',
        meta: [{ text: plural(set.pieces, 'piece') }]
      })
    },
    editor: {
      table: itemSetTable,
      main: (record) => record.template,
      title: (record) => describeItemSet(record.template).name,
      chips: (record) => {
        const set = describeItemSet(record.template)
        return [plural(set.pieces, 'piece'), plural(set.bonuses, 'bonus', 'bonuses')]
      },
      tabs: [
        {
          id: 'pieces',
          label: 'Pieces',
          icon: faLayerGroup,
          render: piecesTab,
          isDirty: (draft, original) =>
            draft.template.name_enus !== original.template.name_enus ||
            memberColumns.some((column) => asNumber(draft.template[column]) !== asNumber(original.template[column]))
        },
        {
          id: 'bonuses',
          label: 'Bonuses',
          icon: faWandMagicSparkles,
          render: bonusesTab,
          isDirty: (draft, original) =>
            [...bonusSlots.flatMap(({ spell, pieces }) => [spell, pieces]), 'req_skill_id', 'req_skill_rank'].some(
              (column) => asNumber(draft.template[column]) !== asNumber(original.template[column])
            )
        },
        {
          id: 'translations',
          label: 'Translations',
          icon: faLanguage,
          sections: [{ title: 'Localized Set Names', columns: [...setNameColumns.slice(1), 'name_flags'] }]
        }
      ],
      issues
    },
    preview: setPreview,
    api,
    toListItem: (record) => describeItemSet(record.template),
    duplicateNote: () =>
      'Copies the name, bonuses and skill requirement. The pieces stay with this set: an item belongs to one set.',
    prepareDelete: async (id) => {
      const assigned = await api.assigned(id)
      if (assigned.length)
        throw new Error(
          `${plural(assigned.length, 'item')} in item_template still belong to this set. Remove its pieces and save first.`
        )
      return {
        details: [h('p', {}, 'Export ItemSet.dbc again after deleting the set.')],
        run: async () => {
          await api.delete(id)
          return 'Item set deleted. Export ItemSet.dbc to apply.'
        }
      }
    }
  })
  return {
    ...page,
    dispose: () => {
      page.dispose?.()
      exporter.dispose()
    }
  }
}
