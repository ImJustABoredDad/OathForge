// {{name}}: adds to the {{pageTitle}} editor: a tab, a header button, a check, a hook that runs
// before Save, and a text on the list's rows. The same calls work on every editor page (items,
// creatures, gameobjects, quests, loot, titles, other) and on other plugins'
// editor pages ("<plugin id>.<page id>"); core.pages.onOpen changes any page at all.
//
// The script runs when the plugin is turned on, and again whenever a file in this folder is
// saved; everything it adds is removed when it's turned off. core.d.ts lists the whole API.
const { toNumber, toText } = core.schema
const h = core.ui.createElement

const PAGE = '{{page}}'

// ── A tab of your own: notes per {{noun}}, kept by the plugin (core.storage), not in the database ──

/**
 * { "<entry>": "text" }, read the first time it's needed. (Not at the top level: the Plugins page
 * checks a plugin by running this script, and database or storage calls there stop the check.)
 */
let notes = null
let loading = null
const loadNotes = () => (loading ??= core.storage.get({}).then((stored) => (notes = stored)))

core.editors.addTab(PAGE, {
  label: 'Notes',
  icon: 'pen',
  render(root, editor) {
    const box = h('textarea', { rows: 8, placeholder: 'Notes about this {{noun}} (only Oath Forge sees them)…' })
    box.style.width = '100%'
    void loadNotes().then(() => (box.value = notes[editor.entry] ?? ''))
    // Kept as you type: notes aren't part of the record, so Save and Revert don't touch them.
    box.addEventListener('input', () => {
      notes[editor.entry] = box.value
      if (!box.value) delete notes[editor.entry]
      void core.storage.set(notes)
    })
    root.append(h('div', { class: 'plugin-tab' }, box))
  }
})

// A text on the right of each list row: here, a mark on the ones with notes (from the second time
// the list is drawn: the first draw starts reading them).
core.editors.addListColumn(PAGE, (row) => {
  if (!notes) {
    void loadNotes()
    return null
  }
  return notes[row.entry] ? 'noted' : null
})

{{example}}
