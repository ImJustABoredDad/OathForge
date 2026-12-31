// Compiles Oath Forge and packages it as a Windows exe in <builds folder>\Oath Forge-<version>_<date>_<time>\,
// a new folder for every build, so older builds are kept. The builds folder is the first argument
// (default: build\ in the project). Run it with Build.bat (or CustomBuild.bat).
import { packager } from '@electron/packager'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// Resolved before changing directory, so a relative argument means relative to where it was run.
const buildsFolder = process.argv[2] ? resolve(process.argv[2]) : join(root, 'build')
process.chdir(root)
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

const pad = (n) => String(n).padStart(2, '0')
const now = new Date()
const stamp =
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_` +
  `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
const out = join(buildsFolder, `Oath Forge-${pkg.version}_${stamp}`)

function run(step, command) {
  console.log(`\n== ${step} ==`)
  const result = spawnSync(command, { shell: true, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`\n${step} failed. Nothing was packaged.`)
    process.exit(result.status ?? 1)
  }
}

run('Type check', 'npm run typecheck')
run('Compile', 'npm run build')

console.log(`\n== Package ==\nOath Forge ${pkg.version} -> ${out}`)
// Only the compiled app (out\) and the production node_modules go in; the source, the build
// folder, this copy's own data (settings.json, queries, plugin-data, logs, Data) and the folders the app
// makes next to its exe (Exports, Backups, Plugins) stay out.
const ignore = [
  /^\/src(\/|$)/,
  /^\/build(\/|$)/,
  /^\/scripts(\/|$)/,
  /^\/Exports(\/|$)/,
  /^\/Backups(\/|$)/,
  /^\/Plugins(\/|$)/,
  /^\/queries(\/|$)/,
  /^\/plugin-data(\/|$)/,
  /^\/Data(\/|$)/,
  /^\/logs(\/|$)/,
  /^\/settings\.json$/,
  /^\/\.[^/]*/,
  /^\/tsconfig[^/]*$/,
  /^\/electron\.vite\.config\.ts$/,
  /^\/(README|CLAUDE)\.md$/,
  /^\/[^/]+\.bat$/,
  /\.map$/
]
const [appPath] = await packager({
  dir: '.',
  name: 'Oath Forge',
  platform: 'win32',
  arch: 'x64',
  out,
  overwrite: true,
  prune: true,
  icon: join(root, 'assets', 'oath-forge.ico'),
  appVersion: pkg.version,
  ignore
})

// The queries folder next to the exe: a folder for each core plugin (and the app) with its TrinityCore 3.3.5 set,
// written from the compiled app's own text (out/main/query-files.js), so the shipped files always match the build.
const { defaultQueryFiles } = createRequire(import.meta.url)(join(root, 'out', 'main', 'query-files.js'))
const files = defaultQueryFiles()
for (const [path, text] of Object.entries(files)) {
  const file = join(appPath, 'queries', path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
console.log(`Queries: ${Object.keys(files).length} sets written to ${join(appPath, 'queries')}`)

console.log(`\nDone: ${join(appPath, 'Oath Forge.exe')}`)
