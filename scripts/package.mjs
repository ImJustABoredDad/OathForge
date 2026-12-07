// Compiles Oath Forge and packages it as a Windows exe in <builds folder>\Oath Forge-<version>_<date>_<time>\,
// a new folder for every build, so older builds are kept. The builds folder is the first argument
// (default: build\ in the project). Run it with Build.bat (or CustomBuild.bat).
import { packager } from '@electron/packager'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
// folder, and the folders the app makes next to its exe (Exports, Plugins) stay out.
const ignore = [
  /^\/src(\/|$)/,
  /^\/build(\/|$)/,
  /^\/scripts(\/|$)/,
  /^\/Exports(\/|$)/,
  /^\/Plugins(\/|$)/,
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
  appVersion: pkg.version,
  ignore
})

console.log(`\nDone: ${join(appPath, 'Oath Forge.exe')}`)
