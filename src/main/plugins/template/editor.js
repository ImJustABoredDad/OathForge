// {{name}}: an editor page like the app's own (list on the left, tabs, New, Duplicate, Delete,
// Save), here for page_text: the pages of books, letters and plaques ("Readable" items and game
// objects). Swap the table, the SQL and the tabs for the table you want to edit.
//
// The script runs when the plugin is turned on, and again whenever a file in this folder is
// saved; everything it adds is removed when it's turned off. core.d.ts lists the whole API.
const { column, table, toNumber, toText } = core.schema
const h = core.ui.createElement

/**
 * page_text, column by column. The editor's fields, checks and "changed" markers all work from
 * this; the first key column is the record's entry.
 */
const pageText = table('page_text', ['ID'], [
  column('ID', 'ID', 'u32', 0, { readonly: true }),
  column('Text', 'Text', 'text', '', {
    hint: 'What the page says. $B is a line break, $N the reader\'s name.',
    control: { kind: 'text', multiline: true }
  }),
  column('NextPageID', 'Next page', 'u32', 0, {
    hint: 'The page shown after this one (page_text ID). 0 = the last page.',
    control: { kind: 'ref', lookup: 'pageText' }
  }),
  column('VerifiedBuild', 'Verified build', 'i32', 0)
])

/** The list's text for a page: its first words. */
const preview = (text) => toText(text).replace(/\$B/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '(empty)'

core.pages.registerRecordEditor({
  id: 'pages',
  title: '{{name}}',
  icon: 'book',{{window}}
  noun: 'page',
  table: pageText,
  // The record is the row itself; for records made of several tables, return an object and
  // say which part is the main row with `main: (record) => record.row`.
  list: {
    // Read once when the page opens: one row per record (entry, name, and anything else).
    load: async () =>
      (await core.database.query('SELECT ID, LEFT(Text, 200) AS Text, NextPageID FROM page_text')).map((r) => ({
        entry: r.ID,
        name: preview(r.Text),
        meta: r.NextPageID ? [`→ ${r.NextPageID}`] : []
      })),
    plural: 'pages',
    placeholder: 'Filter by text or ID…'
  },
  load: async (entry) => (await core.database.query('SELECT * FROM page_text WHERE ID = ?', [entry]))[0] ?? null,
  save: async (row) => {
    await core.database.query('UPDATE page_text SET Text = ?, NextPageID = ?, VerifiedBuild = ? WHERE ID = ?', [
      row.Text,
      row.NextPageID,
      row.VerifiedBuild,
      row.ID
    ])
    return row
  },
  // New and Duplicate: `name` is what was typed in the New dialog (used as the text here).
  create: async (entry, name, copyFrom) => {
    const exists = await core.database.query('SELECT 1 FROM page_text WHERE ID = ?', [entry])
    if (exists.length) throw new Error(`There already is a page ${entry}.`)
    if (copyFrom !== undefined)
      await core.database.query(
        'INSERT INTO page_text (ID, Text, NextPageID, VerifiedBuild) SELECT ?, Text, NextPageID, VerifiedBuild FROM page_text WHERE ID = ?',
        [entry, copyFrom]
      )
    else await core.database.query('INSERT INTO page_text (ID, Text, NextPageID, VerifiedBuild) VALUES (?, ?, 0, 0)', [entry, name])
    return (await core.database.query('SELECT * FROM page_text WHERE ID = ?', [entry]))[0]
  },
  delete: async (entry) => {
    await core.database.query('DELETE FROM page_text WHERE ID = ?', [entry])
    return `Deleted page ${entry}.`
  },
  nextEntry: async () => toNumber((await core.database.query('SELECT COALESCE(MAX(ID), 0) + 1 AS next FROM page_text'))[0].next),
  entryHint: 'A page_text ID nothing uses yet.',
  heading: (row) => `Page ${row.ID}`,
  subtitle: (row) => preview(row.Text),
  toListRow: (row) => ({ entry: row.ID, name: preview(row.Text), meta: row.NextPageID ? [`→ ${row.NextPageID}`] : [] }),
  tabs: [
    // A tab of the main row's fields…
    { label: 'Page', icon: 'book', sections: [{ title: 'Page', columns: ['Text', 'NextPageID'], perRow: 1 }] },
    // …or one that draws whatever it likes.
    {
      label: 'Preview',
      icon: 'eye',
      render(root, editor) {
        const box = h('div', { class: 'plugin-preview' })
        const draw = () => {
          box.replaceChildren(...toText(editor.draft.Text).split(/\$B/i).map((line) => h('p', {}, line)))
        }
        editor.onUpdate(draw)
        draw()
        root.append(box)
      }
    }
  ],
  // Checks run after every change: errors block Save, anything else is a warning.
  validate: (row) => {
    const issues = []
    if (!toText(row.Text).trim()) issues.push('The page has no text.')
    if (toNumber(row.NextPageID) !== 0 && toNumber(row.NextPageID) === toNumber(row.ID))
      issues.push({ level: 'error', message: 'The page leads to itself: readers would never get past it.' })
    return issues
  }
})
