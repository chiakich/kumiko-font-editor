import { activeLayer, type PathData } from '@/domain'
import { showResizeNote } from '@/features/editor/resize/showResizeNote'
import { updatePointPosition } from '@/features/editor/tools/PointerTool/pathEditing'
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
// The longer a fit blocks the drag, the surer the pointer has to rest.
const PAUSE_RATIO = 6
const MAX_LIVE_NODES = 300
const BIG_FIT_MS = 150

type ShownPath = PositionedGlyph['glyph']['path']
// An edit during the drag replaces the path.
type GetPath = () => ShownPath | undefined

interface Fit {
  scaling: AlignTransform
  paths: PathData[]
  note: ResizeNote | null
}

export class StrokeKeepingDrag {
  private readonly part: PathData[]
  private readonly pointIndices: number[]
  private readonly getPath: GetPath
  private readonly snapshot: Map<number, Point>
  private readonly onRefit: (path: ShownPath) => void
  private scaling: AlignTransform | null = null
  private fit: Fit
  private cost = 0
  private nextFitAt = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  private constructor(
    part: PathData[],
    pointIndices: number[],
    snapshot: Map<number, Point>,
    getPath: GetPath,
    onRefit: (path: ShownPath) => void
  ) {
    this.part = part
    this.pointIndices = pointIndices
    this.getPath = getPath
    this.snapshot = snapshot
    this.onRefit = onRefit
    this.fit = {
      scaling: { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 },
      paths: part,
      note: null,
    }
    if (pointIndices.length > MAX_LIVE_NODES) {
      this.cost = BIG_FIT_MS
      this.nextFitAt = Number.POSITIVE_INFINITY
    }
  }

  // Null when the selection is to be scaled plainly.
  static start(
    positioned: PositionedGlyph | undefined,
    snapshot: Map<number, Point>,
    getPath: GetPath,
    onRefit: (path: ShownPath) => void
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
      ? new StrokeKeepingDrag(paths, pointIndices, snapshot, getPath, onRefit)
      : null
  }

  show(updates: Array<{ index: number; x: number; y: number }>) {
    clearTimeout(this.timer)
    this.scaling = readScaling(
      updates.map(({ index }) => this.snapshot.get(index)!),
      updates
    )
    if (performance.now() >= this.nextFitAt) {
      this.refit()
    } else {
      this.timer = setTimeout(
        () => {
          this.refit()
          this.write()
          const path = this.getPath()
          if (path) {
            this.onRefit(path)
          }
        },
        Math.max(PAUSE_MS, this.cost * PAUSE_RATIO)
      )
    }
    this.write()
  }

  stop() {
    clearTimeout(this.timer)
  }

  finish() {
    clearTimeout(this.timer)
    if (!this.scaling || !this.getPath()) {
      return
    }
    if (this.fit.scaling !== this.scaling) {
      this.refit()
    }
    this.write()
    showResizeNote(this.fit.note)
  }

  private refit() {
    const startedAt = performance.now()
    this.fit = {
      scaling: this.scaling!,
      ...resizePart(this.part, this.scaling!),
    }
    this.cost = performance.now() - startedAt
    this.nextFitAt =
      this.cost <= MAX_LIVE_MS
        ? startedAt + this.cost * (1 + REST_RATIO)
        : Number.POSITIVE_INFINITY
  }

  private write() {
    const path = this.getPath()
    if (!path) {
      return
    }
    const { scaling: from, paths } = this.fit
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
        updatePointPosition(path, {
          index: this.pointIndices[index]!,
          x,
          y,
        })
      )
  }
}
