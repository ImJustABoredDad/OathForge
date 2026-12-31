import { h } from '../../lib/dom'
import { OBJECT_KEYS } from './object-panel'
import { TOOL_KEYS } from './terrain-editor'
import { TOOLS } from './terrain-panel'

/** Keys and mouse of one part of the app: [input, what it does]. */
interface KeyGroup {
  title: string
  keys: [string, string][]
  note?: string
}

/** The hints that are an input, not advice ("Note", "Then"…). */
const INPUT = /^(Drag|Click|Shift\+|Ctrl\+|Esc)/

/** Every shortcut of the Editor. The edit mode tools' come from the hints in their panels, so the two always agree. */
function groups(): KeyGroup[] {
  const numberOf = (tool: string): string => {
    const code = Object.keys(TOOL_KEYS).find((k) => TOOL_KEYS[k] === tool)
    return code ? ` (${code.replace('Digit', '')})` : ''
  }
  return [
    {
      title: 'Camera (as in Noggit)',
      keys: [
        ['W / S', 'Fly forward / back (where you look)'],
        ['A / D', 'Strafe left / right'],
        ['Q / E', 'Up / down'],
        ['Right mouse', 'Hold and drag to look around'],
        ['L (hold)', 'Look around without a button'],
        ['← → ↑ ↓', 'Turn, look up / down'],
        ['Shift+wheel', 'Faster / slower (or the speed button in the layer bar)'],
        ['Shift+R', 'Turn around'],
        ['I', 'Invert mouse up / down'],
        ['Home', 'Jump above the point under the cursor']
      ],
      note: 'Mouse look pauses while Shift, Ctrl, Alt or Space is held.'
    },
    {
      title: 'Everywhere in the Editor',
      keys: [
        ['Ctrl+S', 'Save every change'],
        ['Ctrl+Z', 'Undo'],
        ['Ctrl+Y', 'Redo (Ctrl+Shift+Z too)'],
        ['Ctrl+F', 'Find a creature or object (not in edit mode)'],
        ['↑ ↓ Enter', 'In the find box: pick a result and fly to it'],
        ['Esc', 'Close this list, the history or the bookmarks']
      ],
      note: 'Changes are only written when you press Save.'
    },
    {
      title: 'Creatures and objects',
      keys: [
        ['Click', 'Select a creature, object or waypoint'],
        ['Double click', 'Select it and fly to it'],
        ['F', 'Fly to the selection'],
        ['Drag from the panel', 'Spawn a creature or object where it is dropped'],
        ['Drag', 'Move the selected spawn or waypoint on the ground'],
        ['Ctrl+drag', 'Turn the selected spawn to face the cursor'],
        ['T', 'Move along the axes'],
        ['R', 'Turn with the ring, or by dragging the model sideways'],
        ['Del', 'Delete the marked waypoint, else the spawn'],
        ['Esc', 'Stop spawning or adding waypoints, else clear the selection']
      ]
    },
    {
      title: 'Edit mode: every tool',
      keys: [
        ['1 … 9, 0', 'Pick a tool (its number is on its button, and below)'],
        ['Wheel', 'Brush size'],
        ['[ / ]', 'Brush size'],
        ['Ctrl+wheel', 'Brush strength'],
        ['Wheel on a slider', 'Moves it a step (Shift: ten)']
      ]
    },
    ...TOOLS.map(({ id, label, hint, keys }) => ({
      title: `Edit mode: ${label}${numberOf(id)}`,
      keys: id === 'objects' ? OBJECT_KEYS : (keys ?? hint.filter(([input]) => INPUT.test(input)))
    })),
    {
      title: 'New map and Add tiles',
      keys: [
        ['Drag', 'Pick tiles, or drop picked ones'],
        ['Shift+drag', 'The same for a whole box']
      ]
    },
    {
      title: 'Viewer',
      keys: [
        ['Drag', 'Turn the model'],
        ['Right drag', 'Move it'],
        ['Wheel', 'Nearer / further'],
        ['↑ ↓', 'The model before / after it in the list'],
        ['Alt+← / →', 'Back / forward through the models you looked at']
      ]
    },
    {
      title: 'Windows',
      keys: [
        ['Enter', 'In a text box: the main button'],
        ['Esc', 'Cancel']
      ]
    },
    {
      title: 'Lists on the other pages',
      keys: [
        ['Ctrl+S', 'Save the open entry (or the settings)'],
        ['Ctrl+F', 'Search the list'],
        ['↑ ↓', 'In the search box: go through the list'],
        ['Ctrl+click', 'Select several entries'],
        ['Shift+click', 'Select everything up to it']
      ]
    }
  ]
}

/** The list of every shortcut, in columns (the keyboard button's popover). */
export function keyList(): HTMLElement {
  return h(
    'div',
    { class: 'map-help-groups' },
    ...groups().map(({ title, keys, note }) =>
      h(
        'section',
        {},
        h('h2', {}, title),
        h('dl', {}, ...keys.flatMap(([key, what]) => [h('dt', {}, key), h('dd', {}, what)])),
        note ? h('p', { class: 'muted' }, note) : null
      )
    )
  )
}
