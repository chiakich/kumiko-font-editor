import { activeLayer, type PathData } from '@/domain'
import { showResizeNote } from '@/features/editor/resize/showResizeNote'
import {
  updatePointPosition,
  type MutablePointPath,
} from '@/features/editor/tools/PointerTool/pathEditing'
import { getGridSnapStep } from '@/features/editor/tools/PointerTool/snap'
import type { AlignTransform } from '@/lib/components/componentAssembly'
import {
  findSelectedPart,
  readScaling,
  resizePart,
  scalePaths,
  type ResizeNote,
} from '@/lib/components/partResize'
import { getKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'
import type { Point, PositionedGlyph } from '@/sceneView/SceneView'
import { useStore } from '@/store'

// A part that takes longer to fit waits until the pointer rests.
const REST_RATIO = 2
const MAX_LIVE_MS = 25
const PAUSE_MS = 120

interface Fit {
  scaling: AlignTransform
  paths: PathData[]
  note: ResizeNote | null
}

export class StrokeKeepingDrag {
  private readonly part: PathData[]
  private readonly pointIndices: number[]
  private readonly path: MutablePointPath
  private readonly snapshot: Map<number, Point>
  private readonly onRefit: () => void
  private scaling: AlignTransform | null = null
  private step = 1
  private fit: Fit | null = null
  private nextFitAt = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  private constructor(
    part: PathData[],
    pointIndices: number[],
    path: MutablePointPath,
    snapshot: Map<number, Point>,
    onRefit: () => void
  ) {
    this.part = part
    this.pointIndices = pointIndices
    this.path = path
    this.snapshot = snapshot
    this.onRefit = onRefit
  }

  // Null when the selection is to be scaled plainly.
  static start(
    positioned: PositionedGlyph | undefined,
    snapshot: Map<number, Point>,
    onRefit: () => void
  ) {
    const glyph =
      useStore.getState().fontData?.glyphs[positioned?.glyphId ?? '']
    if (!getKeepsStrokeWeight() || !positioned || !glyph) {
      return null
    }
    const indexOf = new Map(
      positioned.pointRefs?.map(({ pathId, nodeId }, index) => [
        `${pathId}:${nodeId}`,
        index,
      ])
    )
    const { paths, blocker } = findSelectedPart(
      activeLayer(glyph).paths,
      [...indexOf].flatMap(([key, index]) => (snapshot.has(index) ? [key] : []))
    )
    const pointIndices = paths.flatMap((path) =>
      path.nodes.map((node) => indexOf.get(`${path.id}:${node.id}`) ?? -1)
    )
    return !blocker && pointIndices.length > 0
      ? new StrokeKeepingDrag(
          paths,
          pointIndices,
          positioned.glyph.path,
          snapshot,
          onRefit
        )
      : null
  }

  show(
    updates: Array<{ index: number; x: number; y: number }>,
    magnification: number
  ) {
    clearTimeout(this.timer)
    this.step = getGridSnapStep(magnification) || 1
    this.scaling = readScaling(
      updates.map(({ index }) => this.snapshot.get(index)!),
      updates
    )
    if (performance.now() >= this.nextFitAt) {
      this.refit()
    } else {
      this.timer = setTimeout(() => {
        this.refit()
        this.write()
        this.onRefit()
      }, PAUSE_MS)
    }
    this.write()
  }

  finish() {
    clearTimeout(this.timer)
    if (!this.scaling) {
      return
    }
    if (this.fit?.scaling !== this.scaling) {
      this.refit()
    }
    this.write()
    showResizeNote(this.fit!.note)
  }

  private refit() {
    const startedAt = performance.now()
    this.fit = {
      scaling: this.scaling!,
      ...resizePart(this.part, this.scaling!, this.step),
    }
    const cost = performance.now() - startedAt
    this.nextFitAt =
      cost <= MAX_LIVE_MS
        ? startedAt + cost * (1 + REST_RATIO)
        : Number.POSITIVE_INFINITY
  }

  private write() {
    const { scaling: from, paths } = this.fit!
    const to = this.scaling!
    const scaleX = to.scaleX / (from.scaleX || 1)
    const scaleY = to.scaleY / (from.scaleY || 1)
    // The last fit, stretched to where the box is now.
    const shown =
      from === to
        ? paths
        : scalePaths(paths, {
            scaleX,
            scaleY,
            offsetX: to.offsetX - from.offsetX * scaleX,
            offsetY: to.offsetY - from.offsetY * scaleY,
          })
    shown
      .flatMap((path) => path.nodes)
      .forEach(({ x, y }, index) =>
        updatePointPosition(this.path, {
          index: this.pointIndices[index]!,
          x,
          y,
          magnification: 0,
        })
      )
  }
}
