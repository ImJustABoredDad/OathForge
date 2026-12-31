import { BatchedMesh, Group, Matrix4, type BufferGeometry, type DataArrayTexture, type ShaderMaterial } from 'three'
import type { M2Batch } from '@shared/model'
import type { WorldUniforms } from './lighting'
import { applyLook } from './animate'
import { createModelMaterial } from './materials'

/**
 * Still models drawn together: every model that doesn't move (no bones that animate, no
 * billboards, no animated textures) is split into parts, one per draw it would make, and each
 * part goes into a BatchedMesh for its material (blend, flags, opacity and texture array page).
 * The layer then draws all of them with one multi-draw per material instead of one draw per
 * model and material. The layer's passes show and hide the copies; nothing is done per frame.
 */

/** One draw of a still model: its own vertices and indices, and what its material is. */
export interface BatchPart {
  /** Which BatchedMesh it goes into: parts with the same key share a material. */
  key: string
  geometry: BufferGeometry
  batch: M2Batch
  page: DataArrayTexture | null
  /** Its constant tint and opacity. */
  look: { tint: [number, number, number]; opacity: number }
}

interface Batch {
  mesh: BatchedMesh
  key: string
  /** Geometries in it, and the vertices and indices of the ones deleted since the last compaction. */
  geometries: number
  wastedVertices: number
  wastedIndices: number
}

/** Where a part's geometry is. */
interface Place {
  batch: Batch
  id: number
}

/** First number of copies in a BatchedMesh (it doubles when full: only their matrices are sent to the GPU again). */
const START_INSTANCES = 1024
/**
 * Room for vertices in the first BatchedMesh of a material and in the ones after it, unless one model needs more. When
 * it's full another is made: a larger one would have to be sent to the GPU as a whole, which stalled for frames when a
 * city came in.
 */
const FIRST_VERTICES = 1 << 13
const VERTICES = 1 << 15

export class StaticBatches {
  readonly root = new Group()
  /** The meshes for each material key. */
  private readonly batches = new Map<string, Batch[]>()
  private readonly materials = new Map<string, ShaderMaterial>()
  /** Per part list (an asset's parts), where the geometry of each is, and how many copies use them. */
  private readonly geometries = new Map<BatchPart[], { places: Place[]; refs: number }>()
  private readonly temp = new Matrix4()

  constructor(private readonly uniforms: WorldUniforms) {
    this.root.name = 'batched'
    this.root.matrixAutoUpdate = false
  }

  /** Places a copy of a model (`matrix`: render space, column-major), hidden; returns its ids, one per part. */
  add(parts: BatchPart[], matrix: ArrayLike<number>): number[] {
    let geometries = this.geometries.get(parts)
    if (!geometries) {
      geometries = { places: parts.map((p) => this.addGeometry(p)), refs: 0 }
      this.geometries.set(parts, geometries)
    }
    geometries.refs++
    this.temp.fromArray(matrix)
    return geometries.places.map(({ batch: { mesh }, id: geometry }) => {
      if (mesh.instanceCount >= mesh.maxInstanceCount) mesh.setInstanceCount(mesh.maxInstanceCount * 2)
      const id = mesh.addInstance(geometry)
      mesh.setMatrixAt(id, this.temp)
      mesh.setVisibleAt(id, false)
      return id
    })
  }

  show(parts: BatchPart[], ids: number[], visible: boolean): void {
    this.geometries.get(parts)!.places.forEach((p, i) => p.batch.mesh.setVisibleAt(ids[i]!, visible))
  }

  move(parts: BatchPart[], ids: number[], matrix: ArrayLike<number>): void {
    this.temp.fromArray(matrix)
    this.geometries.get(parts)!.places.forEach((p, i) => p.batch.mesh.setMatrixAt(ids[i]!, this.temp))
  }

  /** Takes a copy out; the model's geometry goes with its last copy. */
  remove(parts: BatchPart[], ids: number[]): void {
    const geometries = this.geometries.get(parts)
    if (!geometries) return
    geometries.places.forEach((p, i) => p.batch.mesh.deleteInstance(ids[i]!))
    if (--geometries.refs > 0) return
    this.geometries.delete(parts)
    parts.forEach((part, i) => {
      const { batch, id } = geometries.places[i]!
      batch.mesh.deleteGeometry(id)
      batch.wastedVertices += part.geometry.attributes.position!.count
      batch.wastedIndices += part.geometry.index!.count
      if (--batch.geometries > 0) return
      // Empty: it goes, unless it's the only one for its material.
      const all = this.batches.get(batch.key)!
      if (all.length > 1) {
        all.splice(all.indexOf(batch), 1)
        this.root.remove(batch.mesh)
        batch.mesh.dispose()
      } else this.compact(batch)
    })
  }

  dispose(): void {
    for (const all of this.batches.values()) for (const b of all) b.mesh.dispose()
    for (const m of this.materials.values()) m.dispose()
    this.batches.clear()
    this.materials.clear()
    this.geometries.clear()
    this.root.clear()
  }

  /** Closes the gaps the deleted geometries left. */
  private compact(batch: Batch): void {
    batch.mesh.optimize()
    batch.wastedVertices = batch.wastedIndices = 0
  }

  /** A batch for a part with room for its geometry. */
  private batchFor(part: BatchPart, vertices: number, indices: number): Batch {
    let all = this.batches.get(part.key)
    if (!all) this.batches.set(part.key, (all = []))
    for (const b of all) if (b.mesh.unusedVertexCount >= vertices && b.mesh.unusedIndexCount >= indices) return b
    // One that is half gaps has room once they are closed.
    for (const b of all) {
      if (b.wastedVertices * 2 < FIRST_VERTICES) continue
      if (b.mesh.unusedVertexCount + b.wastedVertices < vertices) continue
      if (b.mesh.unusedIndexCount + b.wastedIndices < indices) continue
      this.compact(b)
      return b
    }
    let material = this.materials.get(part.key)
    if (!material) {
      material = createModelMaterial(part.batch, part.page, this.uniforms)
      applyLook(material, part.look)
      this.materials.set(part.key, material)
    }
    const room = Math.max(all.length ? VERTICES : FIRST_VERTICES, vertices)
    const mesh = new BatchedMesh(START_INSTANCES, room, Math.max(room * 2, indices), material)
    // The layer picks what's drawn; sorting and per-copy culling would walk every copy each frame.
    mesh.perObjectFrustumCulled = false
    mesh.sortObjects = false
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    // three sorts the freed ids each time it gives one out: thousands of them for every copy placed while flying.
    // Which one it gives doesn't matter.
    const free = (mesh as unknown as { _availableInstanceIds: number[] })._availableInstanceIds
    free.sort = () => free
    const batch: Batch = { mesh, key: part.key, geometries: 0, wastedVertices: 0, wastedIndices: 0 }
    all.push(batch)
    this.root.add(mesh)
    return batch
  }

  private addGeometry(part: BatchPart): Place {
    const batch = this.batchFor(part, part.geometry.attributes.position!.count, part.geometry.index!.count)
    batch.geometries++
    return { batch, id: batch.mesh.addGeometry(part.geometry) }
  }
}
