import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // apply-update.js swaps the app's files during an update, on its own after the app has closed (main/updates/apply.ts).
    // query-files.js is the shipped query set text with no Electron in it: the packaging script writes the queries folder from it.
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), 'query-files': resolve('src/main/database/query-files.ts'), 'apply-update': resolve('src/main/updates/apply.ts') } } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared') } }
  }
})
