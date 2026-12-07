import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin-api'
import { EXTEND_TARGETS, type PluginTemplate } from '@shared/plugins'
import editorScript from './template/editor.js?raw'
import extendScript from './template/extend.js?raw'
import extendExamples from './template/extend-examples.js?raw'
import templateReadme from './template/README.md?raw'

/**
 * What "New Plugin" writes, and the types every plugin folder gets: the app's shared sources
 * (src/shared, where plugin-api.ts and everything it names live) copied into types/, and a
 * core.d.ts declaring the global `core`, so editors complete the API.
 */

/** src/shared as text, bundled into the build: path relative to src/shared → source. */
const SHARED_SOURCES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../shared/**/*.ts', { query: '?raw', import: 'default', eager: true })
  ).map(([path, text]) => [path.replace(/^\.\.\/\.\.\/shared\//, ''), text])
)

const DECLARATION = `// The global \`core\` every plugin script gets. Written by the app ("Update Types" on the
// Plugins page writes it again); the types it names are in the types folder.
import type { PluginApi } from './types/plugin-api'

declare global {
  const core: PluginApi
}

export {}
`

/** Lets VS Code check and complete plain JavaScript as well as TypeScript. */
const TSCONFIG = {
  compilerOptions: {
    target: 'ES2023',
    module: 'ESNext',
    moduleResolution: 'bundler',
    lib: ['ES2023', 'DOM', 'DOM.Iterable'],
    allowJs: true,
    checkJs: false,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true
  },
  exclude: ['node_modules', 'types']
}

/** extend-examples.js cut into its "// @@ <page>" sections. */
function example(page: string): string {
  const section = extendExamples.split(/^\/\/ @@ /m).find((s) => s.split(/\r?\n/, 1)[0]!.trim() === page)
  if (!section) throw new Error(`No example for the page "${page}".`)
  return section.slice(section.indexOf('\n') + 1).trim()
}

/** plugin.js for a template; `name` goes into comments, and into a '…' string as the page title. */
function script(template: PluginTemplate, name: string): string {
  const quoted = name.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
  if (template.kind === 'extend') {
    const target = EXTEND_TARGETS.find((t) => t.page === template.page)
    if (!target) throw new Error(`"${template.page}" isn't an editor page a plugin can start on.`)
    return extendScript
      .replace('{{example}}', () => example(target.page))
      .replaceAll('{{page}}', target.page)
      .replaceAll('{{pageTitle}}', target.title)
      .replaceAll('{{noun}}', target.noun)
      .replaceAll('{{name}}', name)
  }
  const window =
    template.kind === 'window'
      ? `
  // Its sidebar item opens it in a window of its own (true, or { width, height }).
  window: { width: 1100, height: 750 },`
      : ''
  return editorScript
    .replace('{{window}}', () => window)
    .replace("title: '{{name}}'", () => `title: '${quoted}'`)
    .replaceAll('{{name}}', name)
}

/** Makes a plugin folder from a template. */
export function createFromTemplate(dir: string, id: string, name: string, template: PluginTemplate): void {
  mkdirSync(dir, { recursive: true })
  const manifest: Omit<PluginManifest, 'main'> = {
    id,
    name,
    version: '1.0.0',
    description: '',
    author: '',
    apiVersion: PLUGIN_API_VERSION
  }
  const fill = (text: string): string => text.replaceAll('{{name}}', name.replaceAll('`', "'"))
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(dir, 'plugin.js'), script(template, name))
  writeFileSync(join(dir, 'README.md'), fill(templateReadme))
  writePluginTypes(dir)
}

/** Writes core.d.ts and types/ (replacing the old ones), and a tsconfig.json when there is none. */
export function writePluginTypes(dir: string): void {
  const types = join(dir, 'types')
  rmSync(types, { recursive: true, force: true })
  for (const [path, text] of Object.entries(SHARED_SOURCES)) {
    const file = join(types, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  writeFileSync(join(dir, 'core.d.ts'), DECLARATION)
  if (!existsSync(join(dir, 'tsconfig.json')))
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(TSCONFIG, null, 2) + '\n')
}
