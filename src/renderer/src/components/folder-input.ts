import { faFolderOpen } from '@fortawesome/free-solid-svg-icons'
import { h } from '../lib/dom'
import { fa } from '../lib/icons'

/**
 * A folder path box with a Browse… button. Typing or picking a folder calls `changed` with the
 * new path; set the box from outside with `input.value`. With `pick` it is a box for another kind of path.
 */
export function folderInput(o: {
  placeholder: string
  /** Title of the folder dialog. */
  dialogTitle: string
  /** The path the dialog opens at. */
  current: () => string
  changed: (path: string) => void
  id?: string
  /** What Browse… opens instead of the folder dialog; null when cancelled. */
  pick?: () => Promise<string | null>
}): { input: HTMLInputElement; row: HTMLElement } {
  const input = h('input', {
    type: 'text',
    spellcheck: 'false',
    placeholder: o.placeholder,
    ...(o.id ? { id: o.id } : {})
  })
  const browse = h(
    'button',
    { class: 'btn', title: o.pick ? 'Choose the file' : 'Choose the folder' },
    fa(faFolderOpen),
    'Browse…'
  )
  input.addEventListener('input', () => o.changed(input.value))
  browse.addEventListener('click', async () => {
    const folder = await (o.pick ? o.pick() : window.api.dialog.pickFolder(o.dialogTitle, o.current()))
    if (folder === null) return
    input.value = folder
    o.changed(folder)
  })
  return { input, row: h('div', { class: 'input-row' }, input, browse) }
}
