import {
  faCircleCheck,
  faCircleXmark,
  faClone,
  faCube,
  faFloppyDisk,
  faPlus,
  faRotateLeft,
  faSpinner,
  faTrash,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import type { LookupKind } from '@shared/lookups'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { invalidateLookups } from '../../lib/lookup-cache'
import type { PageInstance } from '../../pages'
import { confirmModal, openModal, unsavedChangesModal } from '../modal'
import { modelViewSettings, saveModelViewSettings, type RecordPreview } from '../preview/preview-panel'
import { RecordEditor, type RecordEditorConfig } from './record-editor'
import type { ListItem } from './record-index'
import { createRecordList, type RecordList, type RecordListConfig } from './record-list'
import { currentPage, emitLocal, fillSlot } from '../../plugins/registry'
import { recordHooks } from '../../plugins/editor'
import { pageHeader } from '../page-header'
import { plural } from '@shared/text'
import { noteShown } from '../../lib/log'

export interface RecordApi<R> {
  load(entry: number): Promise<R | null>
  /** Writes the record (only when Save is pressed) and returns it as saved. */
  save(record: R): Promise<R>
  changeId?(from: number, to: number): Promise<R>
  create(entry: number, name: string, copyFrom?: number): Promise<R>
  /** The entry New suggests; without it the entry box starts empty. */
  nextEntry?(): Promise<number>
}

export interface DeletePlan {
  /** Extra paragraphs for the confirmation (warnings about references…). */
  details: Node[]
  /** Optional checkbox, e.g. "Also delete its spawns". */
  option?: string
  /** Deletes and returns the status message. */
  run(option: boolean): Promise<string>
}

export interface RecordPageConfig<R, L extends ListItem> {
  title: string
  icon: IconDefinition
  /** One record, lower case: "creature", "item". */
  noun: string
  list: RecordListConfig<L>
  editor: RecordEditorConfig<R>
  api: RecordApi<R>
  toListItem(record: R): L
  /** Extra header chips loaded with the record (e.g. spawn count). */
  loadChips?(entry: number): Promise<string[]>
  /** What Duplicate copies, shown in its dialog. */
  duplicateNote(record: R): string
  /** What Delete removes: shown to the user, then run when confirmed. */
  prepareDelete(entry: number, name: string): Promise<DeletePlan>
  /** Shown after a save, e.g. how to apply the change on the server. */
  savedMessage: string
  /** Names of this kind of record shown elsewhere; refreshed after saves. */
  lookupKind?: LookupKind
  /** Under the entry box of New and Duplicate (default: the next free entry). */
  entryHint?: string
  /** The lowest entry New and Duplicate accept (default 1). */
  minEntry?: number
  /** Shown between the page header and the list (e.g. the loot table tabs). */
  subheader?: HTMLElement
  /** False when records have no name of their own (loot): New and Duplicate only ask for the entry. */
  hasName?: boolean
  /** A panel right of the editor that shows the record as edited (tooltip, 3D model). */
  preview?: () => RecordPreview<R>
  /** A record to open as the page opens (another page sent the user here for it). */
  openEntry?: number
  /** Extra buttons in the header, before Save (e.g. Export on the DBC page's Titles tab). */
  headerActions?: Node[]
  /** Called once with the list, for pages that filter it from controls of their own. */
  onList?: (list: RecordList) => void
}

type StatusKind = '' | 'ok' | 'error' | 'busy'

/**
 * A list + editor page: New, Duplicate, Delete, Revert, Save, unsaved-changes prompts and
 * keyboard shortcuts (Ctrl+S, Ctrl+F). The database is only written when a button is pressed.
 */
export function renderRecordPage<R, L extends ListItem>(
  root: HTMLElement,
  config: RecordPageConfig<R, L>
): PageInstance {
  const { noun } = config
  const Noun = noun[0]!.toUpperCase() + noun.slice(1)
  const index = config.list.index
  const hasName = config.hasName ?? true

  const preview = config.preview?.() ?? null
  // Plugins' tabs, checks, buttons, save hooks and list columns for this page.
  const pageId = currentPage()
  const hooks = recordHooks(pageId, config.editor)

  // ── Header ───────────────────────────────────────────────────────
  const newBtn = h('button', { class: 'btn', title: `Create a new ${noun}` }, fa(faPlus), 'New')
  const duplicateBtn = h(
    'button',
    { class: 'btn', title: `Copy this ${noun} to a new entry` },
    fa(faClone),
    'Duplicate'
  )
  const changeIdBtn = h('button', { class: 'btn', title: 'Change the ID of this ' + noun }, 'Change ID')
  const deleteBtn = h('button', { class: 'btn ghost danger-text', title: `Delete this ${noun}` }, fa(faTrash), 'Delete')
  const revertBtn = h('button', { class: 'btn', title: 'Undo unsaved changes' }, fa(faRotateLeft), 'Revert')
  const saveBtn = h('button', { class: 'btn primary', title: 'Save (Ctrl+S)' }, fa(faFloppyDisk), 'Save')
  const dirtyNote = h('span', { class: 'dirty-note' }, 'Unsaved changes')
  const status = h('span', { class: 'inline-status' })
  const previewBtn = preview
    ? h('button', { class: 'btn ghost', title: 'Show or hide the tooltip and 3D model' }, fa(faCube), 'Preview')
    : null

  // ── Body ─────────────────────────────────────────────────────────
  const editor = new RecordEditor<R>(hooks.editor, () => {
    updateHeader()
    if (loaded) preview?.show(editor.record())
  })

  let selection: L[] | null = null
  let deleting = false
  const list = createRecordList(
    { ...config.list, row: hooks.row(config.list.row) },
    (entry) => void open(entry),
    (rows) => {
      selection = rows
      emptyHint.textContent = rows ? 'Click rows to select them. Shift-click to select a range.' : defaultHint
      deleteBtn.replaceChildren(fa(faTrash), rows ? 'Delete selected (' + rows.length.toLocaleString() + ')' : 'Delete')
      deleteBtn.classList.toggle('danger', !!rows?.length)
      deleteBtn.classList.toggle('ghost', !rows?.length)
      deleteBtn.classList.toggle('danger-text', !rows?.length)
      deleteBtn.title = rows ? 'Review selected records before deleting' : 'Delete this ' + noun
      updateHeader()
    }
  )
  config.onList?.(list as RecordList)
  const pluginButtons = hooks.buttons(() => (loaded ? editor : null))
  const defaultHint = 'Pick a ' + noun + ' on the left, or create a new one.'
  const emptyHint = h('p', {}, defaultHint)
  const emptyState = h('div', { class: 'empty-state large' }, fa(config.icon), emptyHint)
  const pane = h('div', { class: 'editor-pane' }, emptyState)
  let loaded = false

  root.replaceChildren(
    pageHeader(
      config.icon,
      config.title,
      newBtn,
      duplicateBtn,
      ...(config.api.changeId ? [changeIdBtn] : []),
      deleteBtn,
      status,
      h('span', { class: 'spacer' }),
      ...(config.headerActions ?? []),
      ...pluginButtons,
      previewBtn ?? '',
      dirtyNote,
      revertBtn,
      saveBtn
    ),
    config.subheader ?? '',
    h('div', { class: 'page-body split' }, list.el, pane, preview?.el ?? '')
  )

  if (preview && previewBtn) {
    const setVisible = (visible: boolean): void => {
      preview.el.hidden = !visible
      previewBtn.classList.toggle('active', visible)
    }
    preview.el.hidden = true
    void modelViewSettings().then((s) => setVisible(s.visible))
    previewBtn.addEventListener('click', () => {
      const visible = !previewBtn.classList.contains('active')
      setVisible(visible)
      void saveModelViewSettings({ visible })
    })
  }

  function setStatus(kind: StatusKind, message = ''): void {
    if (kind === 'error') noteShown(message)
    const icon = { ok: faCircleCheck, error: faCircleXmark, busy: faSpinner, '': null }[kind]
    status.dataset.kind = kind
    status.replaceChildren(icon ? fa(icon, kind === 'busy' ? 'fa-spin' : '') : '', message)
    status.title = message
  }

  function updateHeader(): void {
    const dirty = loaded && editor.isDirty()
    const errors = loaded ? editor.issues().filter((i) => i.level === 'error').length : 0
    dirtyNote.hidden = !dirty
    saveBtn.disabled = !dirty || errors > 0
    saveBtn.title = errors ? `Fix ${plural(errors, 'problem')} first` : 'Save (Ctrl+S)'
    revertBtn.disabled = !dirty
    changeIdBtn.disabled = !loaded || dirty
    changeIdBtn.title = dirty ? 'Save or revert edits before changing the ID' : 'Change the ID of this ' + noun
    duplicateBtn.disabled = !loaded
    deleteBtn.disabled = selection ? !selection.length : !loaded
    for (const button of pluginButtons) button.disabled = !loaded
  }

  // ── Actions ──────────────────────────────────────────────────────

  /** Resolves true when it's fine to move away from the open record. */
  async function canLeave(): Promise<boolean> {
    if (deleting) return false
    if (!loaded || !editor.isDirty()) return true
    const choice = await unsavedChangesModal(`${Noun} ${editor.entry()} (${editor.name()})`)
    if (choice === 'save') return save()
    return choice === 'discard'
  }

  async function open(entry: number): Promise<void> {
    if (loaded && entry === editor.entry()) return
    if (!(await canLeave())) return
    setStatus('busy', 'Loading…')
    try {
      const [record, chips] = await Promise.all([config.api.load(entry), config.loadChips?.(entry) ?? []])
      if (!record) {
        setStatus('error', `${Noun} ${entry} no longer exists.`)
        index.remove(entry)
        return
      }
      show(record, chips)
      setStatus('')
    } catch (err) {
      setStatus('error', errorMessage(err))
    }
  }

  function show(record: R, chips: string[]): void {
    editor.load(record, chips)
    loaded = true
    pane.replaceChildren(editor.el, recordFooter())
    list.setActive(editor.entry())
    updateHeader()
    preview?.show(editor.record())
  }

  /** Plugins' 'record.footer' slot, under the editor. */
  function recordFooter(): HTMLElement {
    return fillSlot('record.footer', { pageId, entry: editor.entry() }, 'record.footer')
  }

  async function save(): Promise<boolean> {
    if (!loaded) return true
    const firstError = editor.issues().find((i) => i.level === 'error')
    if (firstError) {
      editor.showIssue(firstError)
      setStatus('error', 'Fix the problems marked in red first.')
      return false
    }
    setStatus('busy', 'Saving…')
    try {
      const record = await hooks.beforeSave(editor.record())
      const saved = await config.api.save(record)
      const chips = (await config.loadChips?.(editor.entry())) ?? []
      editor.load(saved, chips)
      index.upsert(config.toListItem(saved))
      if (config.lookupKind) invalidateLookups(config.lookupKind)
      updateHeader()
      setStatus('ok', config.savedMessage)
      hooks.afterSave(saved)
      emitLocal('record:saved', { pageId, entry: editor.entry() })
      return true
    } catch (err) {
      setStatus('error', `Could not save: ${errorMessage(err)}`)
      return false
    }
  }

  changeIdBtn.addEventListener('click', () => {
    if (!loaded || editor.isDirty() || !config.api.changeId) return
    const from = editor.entry()
    const input = h('input', { type: 'text', class: 'num', value: String(from) })
    openModal({
      title: `Change ID of ${noun} ${from}`,
      width: 460,
      body: h(
        'div',
        { class: 'form-stack' },
        h('p', {}, editor.name()),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'New ID'), input),
        h(
          'p',
          { class: 'muted' },
          'This immediately moves the record and known world database references. Check scripts, custom tables, character data and client files separately. Reload other open editors before saving them.'
        )
      ),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => {} },
        {
          label: 'Change ID',
          kind: 'primary',
          onClick: async () => {
            const text = input.value.trim()
            const to = Number(text)
            if (!/^\d+$/.test(text) || to < 1 || to > 4294967295) throw new Error('Enter an ID from 1 to 4294967295.')
            if (to === from) throw new Error('Choose a different ID.')
            const saved = await config.api.changeId!(from, to)
            const chips = (await config.loadChips?.(to).catch(() => [])) ?? []
            const previous = index.items().find((item) => item.entry === from)
            index.remove(from)
            index.upsert(previous ? { ...previous, entry: to } : config.toListItem(saved))
            if (config.lookupKind) invalidateLookups(config.lookupKind)
            show(saved, chips)
            setStatus('ok', `Changed ${noun} ID from ${from} to ${to}.`)
            hooks.afterSave(saved)
            emitLocal('record:saved', { pageId, entry: to })
          }
        }
      ]
    })
    input.focus()
    input.select()
  })

  async function create(copyFrom?: R): Promise<void> {
    if (!(await canLeave())) return
    let next: number | null = null
    try {
      next = (await config.api.nextEntry?.()) ?? null
    } catch (err) {
      setStatus('error', errorMessage(err))
      return
    }
    const source = copyFrom ? config.editor.main(copyFrom) : null
    const entryInput = h('input', { type: 'text', class: 'num', value: next === null ? '' : String(next) })
    const nameInput = h('input', { type: 'text', spellcheck: 'false', value: source ? `${source.name} (copy)` : '' })
    const body = h(
      'div',
      { class: 'form-stack' },
      h(
        'p',
        { class: 'muted' },
        copyFrom
          ? config.duplicateNote(copyFrom)
          : 'Starts with default values. You can change everything after it is created.'
      ),
      h(
        'label',
        { class: 'field' },
        h('span', { class: 'field-label' }, 'Entry'),
        entryInput,
        h('span', { class: 'field-hint muted' }, config.entryHint ?? `The next free entry is ${next}.`)
      ),
      hasName ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), nameInput) : null
    )
    openModal({
      title: copyFrom ? `Duplicate ${noun}` : `New ${noun}`,
      icon: copyFrom ? faClone : faPlus,
      body,
      width: 440,
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => {} },
        {
          label: copyFrom ? 'Duplicate' : 'Create',
          kind: 'primary',
          onClick: async () => {
            const text = entryInput.value.trim()
            const min = config.minEntry ?? 1
            if (!/^\d+$/.test(text) || Number(text) < min)
              throw new Error(`Entry must be a whole number above ${min - 1}.`)
            if (hasName && !nameInput.value.trim()) throw new Error('Name is required.')
            const entry = Number(text)
            // The source's id is in the table's key column: entry, Entry (loot), ID (npc_text)…
            const sourceId = source ? Number(source[config.editor.table.key[0]!]) : undefined
            const record = await config.api.create(entry, nameInput.value, sourceId)
            show(record, [])
            index.upsert(config.toListItem(record))
            list.setActive(entry)
            if (config.lookupKind) invalidateLookups(config.lookupKind)
            setStatus('ok', `Created ${noun} ${entry}.`)
          }
        }
      ]
    })
    const focus = hasName ? nameInput : entryInput
    focus.focus()
    focus.select()
  }

  async function removeSelected(rows: L[]): Promise<void> {
    if (!rows.length || deleting || index.isLoading()) return
    if (loaded && editor.isDirty() && rows.some((row) => row.entry === editor.entry())) {
      setStatus('error', 'Save or revert your changes before deleting this record.')
      return
    }
    deleting = true
    root.inert = true
    const removed = new Set<number>()
    const label = rows.length + ' ' + (rows.length === 1 ? noun : config.list.plural)
    let stopped = false
    const progress = h('p', {})
    const stop = () => {
      stopped = true
    }
    let dialog = openModal({
      title: 'Checking references',
      body: progress,
      onCancel: stop,
      buttons: [{ label: 'Cancel', onClick: stop }]
    })
    let current = 0
    try {
      const plans: DeletePlan[] = []
      for (const row of rows) {
        current = row.entry
        progress.textContent = 'Checking ' + (plans.length + 1) + ' of ' + rows.length + '...'
        plans.push(await config.prepareDelete(row.entry, row.name))
        if (stopped) return
      }
      dialog.close()
      const review = h('div', { class: 'delete-review' })
      const options = plans.map((plan, i) => {
        const row = rows[i]!
        const box = h('input', { type: 'checkbox' })
        review.append(
          h(
            'section',
            {},
            h('strong', {}, String(row.entry), '  ', row.name),
            ...plan.details,
            plan.option ? h('label', { class: 'check' }, box, plan.option) : null
          )
        )
        return box
      })
      const checked = h('input', { type: 'checkbox' })
      const optional = options.filter((_, i) => plans[i]!.option)
      for (const box of optional)
        box.addEventListener('change', () => {
          checked.checked = optional.every((box) => box.checked)
          checked.indeterminate = !checked.checked && optional.some((box) => box.checked)
        })
      checked.addEventListener('change', () => {
        for (const box of optional) box.checked = checked.checked
      })
      const body = h(
        'div',
        { class: 'form-stack' },
        h('p', {}, 'Review the records below. Deletions are permanent. If one fails, earlier deletions still apply.'),
        optional.length > 1
          ? h('label', { class: 'check' }, checked, 'Apply all ' + optional.length + ' optional actions below')
          : null,
        review
      )
      if (
        !(await confirmModal({
          title: 'Delete ' + label + '?',
          icon: faTrash,
          message: body,
          confirmLabel: 'Delete ' + rows.length,
          danger: true
        }))
      )
        return
      dialog = openModal({
        title: 'Deleting ' + label,
        body: progress,
        onCancel: stop,
        buttons: [{ label: 'Stop after current record', onClick: stop }]
      })
      for (const [i, plan] of plans.entries()) {
        if (stopped) break
        current = rows[i]!.entry
        progress.textContent = 'Deleting ' + (i + 1) + ' of ' + rows.length + '...'
        await plan.run(options[i]!.checked)
        removed.add(current)
      }
      setStatus('ok', 'Deleted ' + removed.size + ' of ' + label + '.')
    } catch (err) {
      setStatus(
        'error',
        'Deleted ' + removed.size + ' of ' + rows.length + '. Failed at ' + current + ': ' + errorMessage(err)
      )
    } finally {
      dialog.close()
      root.inert = false
      deleting = false
      if (removed.size) {
        if (loaded && removed.has(editor.entry())) {
          loaded = false
          pane.replaceChildren(emptyState)
          preview?.show(null)
          list.setActive(null)
        }
        if (index.removeMany) index.removeMany(removed)
        else for (const entry of removed) index.remove(entry)
        if (config.lookupKind) invalidateLookups(config.lookupKind)
        if (removed.size === rows.length) list.endSelection()
        updateHeader()
      }
    }
  }

  async function remove(): Promise<void> {
    if (selection) return removeSelected(selection)
    if (!loaded) return
    const entry = editor.entry()
    let plan: DeletePlan
    try {
      plan = await config.prepareDelete(entry, editor.name())
    } catch (err) {
      setStatus('error', errorMessage(err))
      return
    }
    const optionBox = h('input', { type: 'checkbox' })
    const body = h(
      'div',
      { class: 'form-stack' },
      ...plan.details,
      plan.option ? h('label', { class: 'check' }, optionBox, h('span', {}, plan.option)) : null
    )
    const confirmed = await confirmModal({
      title: `Delete ${noun}`,
      icon: faTrash,
      message: body,
      confirmLabel: 'Delete',
      danger: true
    })
    if (!confirmed) return
    setStatus('busy', 'Deleting…')
    try {
      const message = await plan.run(optionBox.checked)
      loaded = false
      pane.replaceChildren(emptyState)
      preview?.show(null)
      index.remove(entry)
      if (config.lookupKind) invalidateLookups(config.lookupKind)
      updateHeader()
      setStatus('ok', message)
    } catch (err) {
      setStatus('error', `Could not delete: ${errorMessage(err)}`)
    }
  }

  newBtn.addEventListener('click', () => void create())
  duplicateBtn.addEventListener('click', async () => {
    if (!loaded || !(await canLeave())) return
    const saved = await config.api.load(editor.entry())
    if (saved) void create(saved)
  })
  deleteBtn.addEventListener('click', () => void remove())
  saveBtn.addEventListener('click', () => void save())
  revertBtn.addEventListener('click', () => {
    editor.revert()
    setStatus('')
  })

  function onKey(e: KeyboardEvent): void {
    if (document.querySelector('.modal-overlay')) return
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (!saveBtn.disabled) void save()
    } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      list.focusSearch()
    }
  }
  window.addEventListener('keydown', onKey)
  updateHeader()
  if (config.openEntry !== undefined) void open(config.openEntry)

  return {
    isDirty: () => loaded && editor.isDirty(),
    canLeave,
    dispose: () => {
      window.removeEventListener('keydown', onKey)
      list.dispose()
      preview?.dispose()
    }
  }
}
