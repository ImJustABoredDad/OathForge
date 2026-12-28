import { pathToFileURL } from 'node:url'
import { MpqArchive } from './client/mpq'
import { defaultBuildDbc, defaultParseDbc } from './dbc/codec'
import { expandMeta } from './dbc/definitions'
import { engine, replaceEngine, type EngineBase, type EngineContext, type EngineModule } from './engine'
import { errorText } from '@shared/text'
import { overrideEnum, overrideTable } from '@shared/schema-overrides'

/** One engine module a plugin ships (plugin.json "engine"). */
export interface EngineModuleRef {
  plugin: string
  folder: string
  /** Absolute path of the .mjs file. */
  file: string
}

const base: EngineBase = {
  MpqArchive,
  expandDbcMeta: expandMeta,
  parseWdbc: defaultParseDbc,
  buildWdbc: defaultBuildDbc
}

/**
 * Loads the plugins' engine modules, in order, into this thread's engine (the main process, or a world
 * worker: each thread has its own copy of the engine). Returns what lets every one of them go again. A module that
 * fails to load or throws in install() is reported and skipped; the others still load.
 */
export async function installEngineModules(
  modules: EngineModuleRef[],
  report: (plugin: string, message: string) => void = (plugin, message) => console.error(`[engine ${plugin}]`, message),
  /** Where the modules' log() goes. The main process gives the plugins' log files; a worker thread has none. */
  log: (plugin: string, values: unknown[]) => void = (plugin, values) => console.log(`[engine ${plugin}]`, ...values)
): Promise<() => void> {
  const cleanups: (() => void)[] = []
  for (const ref of modules) {
    const mine: (() => void)[] = []
    try {
      // A new URL each time, so the file is read again rather than taken from the module cache.
      const module = (await import(
        /* @vite-ignore */ `${pathToFileURL(ref.file).href}?v=${Date.now()}`
      )) as EngineModule
      const install = module.install ?? module.default
      if (typeof install !== 'function') throw new Error('The engine module must export install(engine).')
      const ctx: EngineContext = {
        plugin: ref.plugin,
        folder: ref.folder,
        replace: (name, make) => {
          const off = replaceEngine(name, make, ref.plugin)
          mine.push(off)
          return off
        },
        use: engine,
        schema: {
          override: (table, patch) => {
            const off = overrideTable(table, patch)
            mine.push(off)
            return off
          },
          overrideEnum: (list, patch) => {
            const off = overrideEnum(list, patch)
            mine.push(off)
            return off
          }
        },
        base,
        log: (...values) => log(ref.plugin, values)
      }
      const cleanup = await install(ctx)
      if (typeof cleanup === 'function') mine.push(cleanup as () => void)
    } catch (err) {
      report(ref.plugin, errorText(err))
    }
    cleanups.push(() => mine.reverse().forEach((off) => off()))
  }
  return () => cleanups.reverse().forEach((off) => off())
}
