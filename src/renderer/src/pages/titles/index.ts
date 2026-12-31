import {
  faArrowDown19,
  faArrowDown91,
  faCrown,
  faEye,
  faLanguage,
  faTriangleExclamation
} from '@fortawesome/free-solid-svg-icons'
import { asNumber, asText, validateRow } from '@shared/schema'
import type { TitlePreviewSettings } from '@shared/settings'
import {
  charTitles,
  TITLE_MASK_LIMIT,
  translationColumns,
  type CharTitleListItem,
  type CharTitleRecord
} from '@shared/title/tables'
import { dbcExport } from '../../components/dbc-export'
import { humanScene, TitlePreview } from '../../components/title-preview'
import type { EditorContext, EditorIssue } from '../../components/record/record-editor'
import { entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { indexOf } from '../../data/indexes'
import { debounce, errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'

/** "Private %s" → "Private Name", for the list and the header. */
const shown = (title: string): string => title.replace(/%s/g, '‹name›')

const TRANSLATION_TABS = new Set([...translationColumns('male'), ...translationColumns('female')])

function findIssues(record: CharTitleRecord): EditorIssue[] {
  const row = record.template
  const issues: EditorIssue[] = []
  const add = (level: EditorIssue['level'], column: string, message: string): void => {
    issues.push({ level, message, tab: TRANSLATION_TABS.has(column) ? 'translations' : 'title', key: `t:${column}` })
  }
  for (const [column, message] of Object.entries(validateRow(charTitles, row))) add('error', column, message)

  const male = asText(row.male_enus)
  const female = asText(row.female_enus)
  if (!male) add('warning', 'male_enus', 'The male title is empty: male characters would show no title.')
  else if (!male.includes('%s'))
    add('warning', 'male_enus', 'The male title has no %s, so the character’s name isn’t shown with it.')
  if (!female) add('warning', 'female_enus', 'The female title is empty: female characters would show no title.')
  else if (!female.includes('%s'))
    add('warning', 'female_enus', 'The female title has no %s, so the character’s name isn’t shown with it.')

  const id = asNumber(row.id)
  const mask = asNumber(row.mask_id)
  if (mask >= TITLE_MASK_LIMIT)
    add(
      'error',
      'mask_id',
      `Bit index ${mask} is past the ${TITLE_MASK_LIMIT} bits characters have for titles (0–${TITLE_MASK_LIMIT - 1}); nobody could get it.`
    )
  const same = indexOf('titles')
    .items()
    .filter((t) => t.mask === mask && t.entry !== id)
  if (same.length)
    add(
      'warning',
      'mask_id',
      `Bit index ${mask} is also used by ${same
        .slice(0, 3)
        .map((t) => `${t.entry} (${shown(t.name)})`)
        .join(', ')}${same.length > 3 ? '…' : ''}: a character who has one has the other too.`
    )
  return issues
}

/** Name colours of the plate, as the game draws them. */
const PLATE_COLORS: [string, string][] = [
  ['#4f9dff', 'Blue (friendly player)'],
  ['#2dd12d', 'Green (friendly, PvP flagged)'],
  ['#ff3030', 'Red (enemy player)'],
  ['#ffffff', 'White']
]

/** The title as the game writes it: %s becomes the character's name. */
const titled = (title: string, name: string): string =>
  (title.includes('%s') ? title.replace('%s', name) : title).trim()

/**
 * Titles: CharTitles.dbc in the DBC database (imported on the DBC page), as a list + editor like
 * the other table pages. Export writes only CharTitles.dbc to the export folder.
 */
export function renderTitles(root: HTMLElement): PageInstance {
  const api = window.api.titles

  // ── Export ───────────────────────────────────────────────────────
  const exporter = dbcExport({
    tables: ['chartitles'],
    files: ['CharTitles.dbc'],
    noun: 'title',
    isDirty: () => page.isDirty?.() ?? false
  })

  // ── Preview tab: a character with the title over its head, as it looks in game ──
  // One 3D view for the page, moved into the tab each time it's drawn (WebGL contexts are scarce).
  let preview: TitlePreview | null = null
  let player: TitlePreviewSettings = { name: 'Arthas', guild: '', gender: 0, color: PLATE_COLORS[0]![0] }
  const savePlayer = debounce(() => {
    void window.api.settings.update('titlePreview', player).catch(() => {})
  }, 400)
  void window.api.settings.get().then((s) => (player = { ...s.titlePreview }))

  function previewTab(ctx: EditorContext<CharTitleRecord>): Node[] {
    preview ??= new TitlePreview()
    const view = preview
    const nameBox = h('input', { type: 'text', maxlength: '12', placeholder: 'Player name' })
    const guildBox = h('input', { type: 'text', maxlength: '24', placeholder: 'None' })
    const genderBox = h(
      'select',
      {},
      h('option', { value: '0' }, 'Male (male title)'),
      h('option', { value: '1' }, 'Female (female title)')
    )
    const colorBox = h('select', {}, ...PLATE_COLORS.map(([value, label]) => h('option', { value }, label)))
    const shownText = h('div', { class: 'tp-hint' })
    const reset = h('button', { class: 'btn small', type: 'button' }, 'Reset Camera')
    reset.addEventListener('click', () => view.resetCamera())

    const draw = (): void => {
      const t = ctx.draft().template
      const male = asText(t.male_enus)
      const title = player.gender ? asText(t.female_enus).trim() || male : male
      const name = player.name.trim() || 'Name'
      const text = titled(title, name) || name
      view.setPlate(text, player.guild.trim(), player.color)
      shownText.textContent = `Shown: ${text}`
      const gender = player.gender
      if (gender !== view.gender) {
        view.gender = gender
        view.setMessage('Loading the character…')
        void humanScene(gender)
          .then((scene) => {
            if (gender !== player.gender) return
            if ('unavailable' in scene) view.setMessage(scene.unavailable || 'The character model could not be loaded.')
            else void view.show(scene)
          })
          .catch((err) => view.setMessage(errorMessage(err)))
      }
    }
    const changed = (): void => {
      player = { name: nameBox.value, guild: guildBox.value, gender: Number(genderBox.value), color: colorBox.value }
      draw()
      savePlayer()
    }
    for (const box of [nameBox, guildBox]) box.addEventListener('input', changed)
    for (const box of [genderBox, colorBox]) box.addEventListener('change', changed)
    nameBox.value = player.name
    guildBox.value = player.guild
    genderBox.value = String(player.gender)
    colorBox.value = player.color
    ctx.onUpdate(draw)
    draw()

    const field = (label: string, control: HTMLElement): HTMLElement =>
      h('label', {}, h('span', { class: 'field-label' }, label), control)
    return [
      h(
        'div',
        { class: 'tp-layout' },
        h(
          'div',
          { class: 'tp-controls' },
          field('Player name', nameBox),
          field('Guild', guildBox),
          field('Character', genderBox),
          field('Name colour', colorBox),
          shownText,
          h(
            'div',
            { class: 'tp-hint' },
            'A human character from the client files. Drag to turn the camera, scroll to zoom. The plate updates as you edit the title.'
          ),
          h('div', {}, reset)
        ),
        view.el
      )
    ]
  }

  // ── Page ─────────────────────────────────────────────────────────
  const page = renderRecordPage<CharTitleRecord, CharTitleListItem>(root, {
    title: 'Titles',
    icon: faCrown,
    noun: 'title',
    lookupKind: 'charTitle',
    headerActions: exporter.actions,
    savedMessage:
      'Saved to the DBC database. Export CharTitles.dbc, then put it in a client patch (DBFilesClient\\CharTitles.dbc) and in the server’s dbc folder, and restart worldserver.',

    list: {
      index: indexOf('titles'),
      settingsKey: 'titleList',
      plural: 'titles',
      placeholder: 'Filter by title or ID…',
      sorts: [
        entrySort('ID'),
        nameSort('Title'),
        {
          key: 'mask',
          label: 'Bit Index',
          ascending: faArrowDown19,
          descending: faArrowDown91,
          compare: (a, b) => a.mask - b.mask || a.entry - b.entry
        }
      ],
      matches: (t, q) => t.name.toLowerCase().includes(q) || t.female.toLowerCase().includes(q),
      row: (t) => ({
        name: shown(t.name) || '(no title)',
        sub: t.female && t.female !== t.name ? `Female: ${shown(t.female)}` : null,
        meta: [{ text: `bit ${t.mask}`, className: 'list-rank' }]
      })
    },

    editor: {
      table: charTitles,
      main: (r) => r.template,
      title: (r) => shown(asText(r.template.male_enus)) || '(no title)',
      subtitle: (r) => {
        const female = asText(r.template.female_enus)
        return female && female !== asText(r.template.male_enus) ? `Female: ${shown(female)}` : null
      },
      tabs: [
        {
          id: 'title',
          label: 'Title',
          icon: faCrown,
          sections: [
            { title: 'Title', columns: ['male_enus', 'female_enus'] },
            { title: 'Settings', columns: ['mask_id', 'condition'] }
          ]
        },
        {
          id: 'translations',
          label: 'Translations',
          icon: faLanguage,
          sections: [
            { title: 'Male', columns: translationColumns('male') },
            { title: 'Female', columns: translationColumns('female') },
            { title: 'Locale Flags', columns: ['male_flags', 'female_flags'] }
          ]
        },
        { id: 'preview', label: 'Preview', icon: faEye, render: previewTab, isDirty: () => false }
      ],
      issues: findIssues,
      chips: (r) => [`Bit ${asNumber(r.template.mask_id)}`]
    },

    api: {
      load: (id) => api.load(id),
      save: (record) => api.save(record),
      create: (id, name, copyFrom) => api.create(id, name, copyFrom),
      nextEntry: () => api.nextEntry()
    },
    toListItem: (r) => ({
      entry: asNumber(r.template.id),
      name: asText(r.template.male_enus),
      female: asText(r.template.female_enus),
      mask: asNumber(r.template.mask_id)
    }),
    duplicateNote: (r) =>
      `Copies title ${r.template.id} to a new ID, with every translation. It gets the first free bit index, since two titles can’t share one.`,
    prepareDelete: async (id) => ({
      details: [
        h(
          'p',
          {},
          `Delete title ${id} from the chartitles table? It cannot be undone. The client and server keep it until CharTitles.dbc is exported and replaced.`
        ),
        h(
          'div',
          { class: 'callout warning' },
          fa(faTriangleExclamation),
          h('p', {}, 'Quests and achievements that reward this title (quest_template.RewardTitle…) would give nothing.')
        )
      ],
      run: async () => {
        await api.delete(id)
        return `Deleted title ${id}. Export CharTitles.dbc to apply it.`
      }
    })
  })

  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => {
      preview?.dispose()
      exporter.dispose()
      page.dispose?.()
    }
  }
}
