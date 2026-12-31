import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ClientDataSettings } from '@shared/settings'
import type {
  GroundSample,
  NavMeshTile,
  NavMode,
  ServerDataFolders,
  ServerDataStatus,
  ServerPath
} from '@shared/server-data'
import { GridMaps } from './grid-map'
import { NavMesh } from './mmap'
import { VMaps } from './vmap'

/**
 * The server's maps, vmaps and mmaps (see grid-map.ts, vmap.ts, mmap.ts). By default they're the
 * folders next to the DBC folder (its parent is the Data folder the server reads); with
 * `clientData.customServerData` on, each comes from its own setting (mapsPath, vmapsPath,
 * mmapsPath), and an empty one falls back to the default place. Only reads.
 *
 * Runs in a thread (worker.ts); the main process asks through ServerDataThread (thread.ts).
 */

/** How far below a point TrinityCore looks for a building's floor (Map::GetHeight's default). */
const SEARCH_DEPTH = 50

type Kind = keyof ServerDataFolders
const KINDS: Kind[] = ['maps', 'vmaps', 'mmaps']

export type ServerDataSettings = Pick<
  ClientDataSettings,
  'dbcPath' | 'customServerData' | 'mapsPath' | 'vmapsPath' | 'mmapsPath'
>

export class ServerData {
  private current: {
    key: string
    folders: ServerDataFolders
    maps: GridMaps | null
    vmaps: VMaps | null
    meshes: Map<number, NavMesh | null>
  } | null = null

  constructor(private readonly settings: () => ServerDataSettings) {}

  /** The folder of each kind, and the folders set in Settings that don't exist. */
  private locate(): { folders: ServerDataFolders; custom: boolean; problem: string | null } {
    const s = this.settings()
    const dbc = s.dbcPath.trim()
    const parent = dbc ? dirname(dbc.replace(/[\\/]+$/, '')) : ''
    const set: Record<Kind, string> = {
      maps: s.customServerData ? s.mapsPath.trim() : '',
      vmaps: s.customServerData ? s.vmapsPath.trim() : '',
      mmaps: s.customServerData ? s.mmapsPath.trim() : ''
    }
    const folders: ServerDataFolders = { maps: null, vmaps: null, mmaps: null }
    const missing: string[] = []
    for (const kind of KINDS) {
      if (set[kind]) {
        if (existsSync(set[kind])) folders[kind] = set[kind]
        else missing.push(set[kind])
      } else if (parent && existsSync(join(parent, kind))) folders[kind] = join(parent, kind)
    }
    const problem = missing.length ? `Not found: ${missing.join(', ')}.` : null
    return { folders, custom: s.customServerData, problem }
  }

  private open(): NonNullable<ServerData['current']> {
    const { folders } = this.locate()
    const key = JSON.stringify(folders)
    if (this.current?.key !== key)
      this.current = {
        key,
        folders,
        maps: folders.maps ? new GridMaps(folders.maps) : null,
        vmaps: folders.vmaps ? new VMaps(folders.vmaps) : null,
        meshes: new Map()
      }
    return this.current
  }

  private mesh(mapId: number): NavMesh | null {
    const data = this.open()
    const folder = data.folders.mmaps
    if (!folder) return null
    let mesh = data.meshes.get(mapId)
    if (mesh === undefined) {
      mesh = NavMesh.exists(folder, mapId) ? new NavMesh(folder, mapId) : null
      data.meshes.set(mapId, mesh)
    }
    return mesh
  }

  status(mapId: number | null): ServerDataStatus {
    const found = this.locate()
    const data = this.open()
    const pad = mapId === null ? '' : String(mapId).padStart(3, '0')
    return {
      folders: found.folders,
      custom: found.custom,
      problem: found.problem,
      maps: mapId !== null && !!data.folders.maps && this.anyMapTile(data.folders.maps, pad),
      vmaps: mapId !== null && !!data.vmaps?.has(mapId),
      mmaps: mapId !== null && this.mesh(mapId) !== null
    }
  }

  private mapIds = new Map<string, Set<string>>()
  /** Whether the maps folder has a .map tile of this map (names start with the 3-digit map id). */
  private anyMapTile(folder: string, pad: string): boolean {
    let ids = this.mapIds.get(folder)
    if (!ids) {
      ids = new Set()
      try {
        for (const name of readdirSync(folder)) if (name.endsWith('.map')) ids.add(name.slice(0, 3))
      } catch {
        // no maps folder
      }
      this.mapIds.set(folder, ids)
    }
    return ids.has(pad)
  }

  /**
   * The ground under each [x, y, z]: the better of the terrain and a building's floor, judged from
   * the point's own height (Map::GetHeight), with every surface listed.
   */
  heights(mapId: number, points: [number, number, number][], depth = SEARCH_DEPTH): GroundSample[] {
    const data = this.open()
    if (!data.maps && !data.vmaps) return points.map(() => ({ height: null, surfaces: [], source: null, liquid: null }))
    return points.map(([x, y, z]) => {
      const terrain = data.maps?.height(mapId, x, y) ?? null
      const floors = data.vmaps?.surfaces(mapId, x, y, z + 2, depth + 2) ?? []
      const surfaces = terrain === null ? floors : [...floors, terrain].sort((a, b) => b - a)
      let height: number | null = terrain
      let source: GroundSample['source'] = terrain === null ? null : 'map'
      const floor = floors[0]
      if (floor !== undefined && (terrain === null || floor > terrain || Math.abs(terrain - z) > Math.abs(floor - z))) {
        height = floor
        source = 'vmap'
      }
      return { height, surfaces, source, liquid: data.maps?.liquid(mapId, x, y) ?? null }
    })
  }

  /** A navmesh path; `step` > 0 adds points along it at that spacing, on the ground. */
  path(
    mapId: number,
    from: [number, number, number],
    to: [number, number, number],
    mode: NavMode,
    step = 0
  ): ServerPath {
    const mesh = this.mesh(mapId)
    if (!mesh) return { found: false, partial: false, points: [] }
    const result = mesh.findPath(from, to, mode)
    return step > 0 ? { ...result, points: mesh.densify(result.points, step) } : result
  }

  /**
   * Where the segment a→b first meets a building (a fraction of the way, 0–1), or null when it's
   * clear. Terrain isn't included: the caller has its own.
   */
  raycast(mapId: number, a: [number, number, number], b: [number, number, number]): number | null {
    return this.open().vmaps?.firstHit(mapId, a, b) ?? null
  }

  navmesh(mapId: number, gx: number, gy: number): NavMeshTile | null {
    return this.mesh(mapId)?.draw(gx, gy) ?? null
  }

  lineOfSight(mapId: number, a: [number, number, number], b: [number, number, number]): boolean {
    return this.open().vmaps?.lineOfSight(mapId, a, b) ?? true
  }
}
