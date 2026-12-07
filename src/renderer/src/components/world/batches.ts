import { BatchedMesh, Group, Matrix4, type BufferGeometry, type DataArrayTexture } from 'three'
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
  /** Vertices of geometries deleted since the last compaction. */
  wasted: number
}

/** First sizes of a BatchedMesh (it doubles when full). */
const START_INSTANCES = 1024
const START_VERTICES = 1 << 16

/** A BatchedMesh's capacity (three keeps it in fields of its own). */
function sizes(mesh: BatchedMesh): { vertices: number; indices: number } {
  const m = mesh as unknown as { _maxVertexCount: number; _maxIndexCount: number }
  return { vertices: m._maxVertexCount, indices: m._maxIndexCount }
}

export class StaticBatches {
  readonly root = new Group()
  private readonly batches = new Map<string, Batch>()
  /** Per part list (an asset's parts), its geometry in each batch, and how many copies use them. */
  private readonly geometries = new Map<BatchPart[], { ids: number[]; refs: number }>()
  private readonly temp = new Matrix4()

  constructor(private readonly uniforms: WorldUniforms) {
    this.root.name = 'batched'
    this.root.matrixAutoUpdate = false
  }

  /** Places a copy of a model (`matrix`: render space, column-major), hidden; returns its ids, one per part. */
  add(parts: BatchPart[], matrix: ArrayLike<number>): number[] {
    let geometries = this.geometries.get(parts)
    if (!geometries) {
      geometries = { ids: parts.map((p) => this.addGeometry(p)), refs: 0 }
      this.geometries.set(parts, geometries)
    }
    geometries.refs++
    this.temp.fromArray(matrix)
    return parts.map((part, i) => {
      const { mesh } = this.batch(part)
      if (mesh.instanceCount >= mesh.maxInstanceCount) mesh.setInstanceCount(mesh.maxInstanceCount * 2)
      const id = mesh.addInstance(geometries.ids[i]!)
      mesh.setMatrixAt(id, this.temp)
      mesh.setVisibleAt(id, false)
      return id
    })
  }

  show(parts: BatchPart[], ids: number[], visible: boolean): void {
    parts.forEach((part, i) => this.batches.get(part.key)!.mesh.setVisibleAt(ids[i]!, visible))
  }

  move(parts: BatchPart[], ids: number[], matrix: ArrayLike<number>): void {
    this.temp.fromArray(matrix)
    parts.forEach((part, i) => this.batches.get(part.key)!.mesh.setMatrixAt(ids[i]!, this.temp))
  }

  /** Takes a copy out; the model's geometry goes with its last copy. */
  remove(parts: BatchPart[], ids: number[]): void {
    parts.forEach((part, i) => this.batches.get(part.key)!.mesh.deleteInstance(ids[i]!))
    const geometries = this.geometries.get(parts)
    if (!geometries || --geometries.refs > 0) return
    this.geometries.delete(parts)
    parts.forEach((part, i) => {
      const batch = this.batches.get(part.key)!
      batch.mesh.deleteGeometry(geometries.ids[i]!)
      batch.wasted += part.geometry.attributes.position!.count
      // Compact once half of it is gone.
      if (batch.wasted > batch.mesh.unusedVertexCount + START_VERTICES && batch.wasted * 2 > this.used(batch)) {
        batch.mesh.optimize()
        batch.wasted = 0
      }
    })
  }

  dispose(): void {
    for (const b of this.batches.values()) {
      b.mesh.dispose()
      ;(b.mesh.material as { dispose(): void }).dispose()
    }
    this.batches.clear()
    this.geometries.clear()
    this.root.clear()
  }

  private used(batch: Batch): number {
    return sizes(batch.mesh).vertices - batch.mesh.unusedVertexCount
  }

  private batch(part: BatchPart): Batch {
    let batch = this.batches.get(part.key)
    if (!batch) {
      const material = createModelMaterial(part.batch, part.page, this.uniforms)
      applyLook(material, part.look)
      const mesh = new BatchedMesh(START_INSTANCES, START_VERTICES, START_VERTICES * 2, material)
      // The layer picks what's drawn; sorting and per-copy culling would walk every copy each frame.
      mesh.perObjectFrustumCulled = false
      mesh.sortObjects = false
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      batch = { mesh, wasted: 0 }
      this.batches.set(part.key, batch)
      this.root.add(mesh)
    }
    return batch
  }

  private addGeometry(part: BatchPart): number {
    const { mesh } = this.batch(part)
    const vertices = part.geometry.attributes.position!.count
    const indices = part.geometry.index!.count
    if (mesh.unusedVertexCount < vertices || mesh.unusedIndexCount < indices) {
      const max = sizes(mesh)
      const usedVertices = max.vertices - mesh.unusedVertexCount
      const usedIndices = max.indices - mesh.unusedIndexCount
      let v = max.vertices
      let i = max.indices
      while (v - usedVertices < vertices) v *= 2
      while (i - usedIndices < indices) i *= 2
      mesh.setGeometrySize(v, i)
    }
    return mesh.addGeometry(part.geometry)
  }
}
