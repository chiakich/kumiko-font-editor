import type { StrokeNode } from '@/domain'
import { alignPoint, lockToAxis } from '@/features/editor/strokes/strokeSnap'
import {
  changeWeight,
  describeWeight,
} from '@/features/editor/strokes/changeWeight'
import { scaleSelection } from '@/features/editor/strokes/scaleSelection'
import { StrokePreview } from '@/features/editor/strokes/strokePreview'
import { toggleStrokeCorner } from '@/features/editor/strokes/strokePoint'
import { setActiveStrokePoint } from '@/features/editor/strokes/strokeState'
import {
  BaseTool,
  type EventStream,
  type SceneControllerInterface,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import { asyncEventIterator } from '@/features/editor/tools/PointerTool/events'
import {
  getTransformScaleUpdate,
  type TransformHandleId,
} from '@/features/editor/tools/PointerTool/transform'
import { cross, distance, dot, type Point } from '@/lib/curves/bezier'
import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import { drawStroke, pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import {
  findStrokeTarget,
  getAlignableStrokes,
  getEditableStrokes,
  getOnlySelectedStroke,
  getSelectedStrokes,
  getStrokeHandles,
  type ShownStroke,
  type StrokeTarget,
} from '@/lib/strokes/shownStrokes'
import type { Stroke } from '@/lib/strokes/stroke'
import {
  addLinePoint,
  bendSegment,
  findNearestPlace,
  listPointIndices,
  listSegments,
  moveLinePoint,
} from '@/lib/strokes/strokeLine'
import { leftOf } from '@/lib/strokes/sides'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

const SNAP_PIXELS = 7
const DRAG_PIXELS = 3

interface Press {
  eventStream: EventStream
  point: Point
  transformHandle?: TransformHandleId
  isToggling: boolean
}

export class StrokeEditing {
  private readonly model: SceneModel
  private readonly controller: SceneControllerInterface
  private readonly canvas: CanvasController
  private readonly localPoint: (event: ToolEvent) => Point

  constructor(
    model: SceneModel,
    controller: SceneControllerInterface,
    canvas: CanvasController,
    localPoint: (event: ToolEvent) => Point
  ) {
    this.model = model
    this.controller = controller
    this.canvas = canvas
    this.localPoint = localPoint
  }

  getCursor(point: Point) {
    const target = this.findTarget(point)?.target
    return target && (target.kind === 'weight' ? 'ew-resize' : 'pointer')
  }

  // Infinity when no handle can be caught from here.
  getHandleDistance(point: Point) {
    return this.findTarget(point)?.target.away ?? Infinity
  }

  // True when the press was meant for a stroke.
  async handlePress(press: Press): Promise<boolean> {
    const found = press.isToggling ? null : this.findTarget(press.point)
    if (found) {
      await this.dragTarget(found.shown, found.target, press)
      return true
    }
    setActiveStrokePoint(null)
    const strokes = getSelectedStrokes(
      getEditableStrokes(this.model),
      this.controller.selection
    )
    if (press.transformHandle && strokes.length > 0) {
      await this.dragBox(press, press.transformHandle)
      return true
    }
    return false
  }

  private get reach() {
    return this.controller.mouseClickMargin / this.canvas.magnification
  }

  private findTarget(point: Point) {
    const shown = getOnlySelectedStroke(
      getEditableStrokes(this.model),
      this.controller.selection
    )
    const target =
      shown &&
      findStrokeTarget(
        shown.stroke,
        point,
        this.reach,
        this.canvas.magnification
      )
    return target ? { shown, target } : null
  }

  // The first of the two clicks can have been the one that selected it.
  handleDoublePress(
    point: Point,
    selectionBefore = new Set<string>(),
    isTouch = false
  ) {
    const strokes = getEditableStrokes(this.model)
    const shown = getOnlySelectedStroke(strokes, this.controller.selection)
    if (!shown) return false
    const target = this.findTarget(point)?.target
    const { line } = shown.stroke
    const place = findNearestPlace(line, point)
    const isOnLine = distance(place, point) <= this.reach
    if (!target && !isOnLine && !this.isInside(shown, point)) return false
    if (getOnlySelectedStroke(strokes, selectionBefore) !== shown) return true
    if (target?.kind === 'point') {
      const glyphId = this.model.glyph?.glyphId
      // A finger covers more than one point; it has buttons for this.
      if (glyphId && !isTouch) toggleStrokeCorner(glyphId, shown, target.index)
    } else if (isOnLine && target?.kind !== 'weight') {
      const added = addLinePoint(line, place)
      this.save(shown, added.line)
      setActiveStrokePoint({
        pathId: shown.pathId,
        index: added.index,
        count: added.line.length,
      })
    }
    return true
  }

  private isInside({ contourIndex }: ShownStroke, point: Point) {
    const path = this.model.glyph?.glyph.path.contourToPath2D?.(contourIndex)
    return Boolean(
      path && this.canvas.context.isPointInPath(path, point.x, point.y)
    )
  }

  private save(shown: ShownStroke, line: StrokeNode[]) {
    const glyphId = this.model.glyph?.glyphId
    if (glyphId && line !== shown.stroke.line) {
      useStore
        .getState()
        .updateStrokes(glyphId, [
          { pathId: shown.pathId, stroke: { ...shown.stroke, line } },
        ])
    }
  }

  private async dragTarget(
    shown: ShownStroke,
    target: StrokeTarget,
    { eventStream, point: start }: Press
  ) {
    const preview = StrokePreview.start(
      this.model,
      this.controller,
      this.canvas
    )
    const path = preview?.paths.find(({ id }) => id === shown.pathId)
    if (!preview || !path) {
      eventStream.done()
      return
    }
    setActiveStrokePoint(
      target.kind === 'point'
        ? {
            pathId: shown.pathId,
            index: target.index,
            count: shown.stroke.line.length,
          }
        : null
    )
    const kind = pickOutlineKind(preview.paths, useStore.getState().fontData)
    const threshold = DRAG_PIXELS / this.canvas.magnification
    let stroke: Stroke | null = null
    const show = (event: ToolEvent) => {
      const point = this.localPoint(event)
      if (!stroke && !BaseTool.shouldInitiateDrag(start, point, threshold)) {
        return
      }
      const next = this.change(shown.stroke, target, start, point, event)
      const drawn = drawStroke(path, next, kind)
      if (!drawn) return
      stroke = next
      preview.show(
        preview.paths.map((other) => (other === path ? drawn : other))
      )
      this.model.selectionTransformBounds = undefined
      preview.select([path.id])
    }
    await this.follow(eventStream, show)
    this.model.alignmentGuides = []
    this.model.strokeLabel = undefined
    const isKept =
      stroke !== null &&
      preview.isCurrent &&
      // It can have come back to where it was.
      JSON.stringify(stroke) !== JSON.stringify(shown.stroke)
    preview.end({ isKept })
    if (isKept) {
      useStore
        .getState()
        .updateStrokes(preview.glyphId, [{ pathId: path.id, stroke: stroke! }])
    }
    this.canvas.requestUpdate()
  }

  // Keys that are pressed on the way count at once.
  private async follow(
    eventStream: EventStream,
    show: (event: ToolEvent) => void
  ) {
    let last: ToolEvent | undefined
    const handleKey = ({ altKey, ctrlKey, shiftKey }: KeyboardEvent) => {
      if (
        last &&
        (altKey !== last.altKey ||
          ctrlKey !== last.ctrlKey ||
          shiftKey !== last.shiftKey)
      ) {
        last = { ...last, altKey, ctrlKey, shiftKey }
        show(last)
      }
    }
    window.addEventListener('keydown', handleKey)
    window.addEventListener('keyup', handleKey)
    try {
      for await (const event of asyncEventIterator(eventStream)) {
        last = event
        show(event)
      }
    } finally {
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('keyup', handleKey)
    }
  }

  private change(
    stroke: Stroke,
    target: StrokeTarget,
    start: Point,
    point: Point,
    event: ToolEvent
  ): Stroke {
    const by = { x: point.x - start.x, y: point.y - start.y }
    this.model.alignmentGuides = []
    if (target.kind === 'weight') {
      return this.changeWeight(stroke, target.side, by)
    }
    if (target.kind === 'bend') {
      return this.bend(stroke, target.segment, by, event)
    }
    const node = stroke.line[target.index]!
    const place = { x: node.x + by.x, y: node.y + by.y }
    return {
      ...stroke,
      line: moveLinePoint(
        stroke.line,
        target.index,
        this.snap(stroke, target.index, place, event)
      ),
    }
  }

  private changeWeight(stroke: Stroke, side: 1 | -1, by: Point): Stroke {
    const { middle, weights } = getStrokeHandles(
      stroke,
      this.canvas.magnification
    )
    const across = leftOf(middle.direction)
    const next = {
      ...stroke,
      weight: changeWeight(
        stroke.weight,
        middle.direction,
        2 * side * dot(by, across)
      ),
    }
    const handle = weights.find((weight) => weight.side === side)!
    this.model.strokeLabel = {
      text: describeWeight(next, middle.direction),
      x: handle.x + by.x,
      y: handle.y + by.y,
    }
    return next
  }

  private bend(
    stroke: Stroke,
    segment: number,
    by: Point,
    { ctrlKey }: ToolEvent
  ): Stroke {
    const { curve } = listSegments(stroke.line)[segment]!
    const [from, to] = [curve[0]!, curve.at(-1)!]
    const chord = { x: to.x - from.x, y: to.y - from.y }
    const away =
      Math.abs(cross(chord, by)) / (Math.hypot(chord.x, chord.y) || 1)
    const isStill =
      curve.length === 2 &&
      !ctrlKey &&
      away < SNAP_PIXELS / this.canvas.magnification
    return isStill
      ? stroke
      : { ...stroke, line: bendSegment(stroke.line, segment, by) }
  }

  private snap(
    { line }: Stroke,
    index: number,
    place: Point,
    { ctrlKey, shiftKey }: ToolEvent
  ): Point {
    const node = line[index]!
    const points = listPointIndices(line)
    if (shiftKey) {
      return lockToAxis(place, this.findAxisOrigin(line, index) ?? node)
    }
    if (ctrlKey) return place
    const others =
      node.kind === 'offcurve'
        ? [line[index - 1]!, line[index + 1]!].filter(
            ({ kind }) => kind === 'oncurve'
          )
        : [
            ...points.filter((at) => at !== index).map((at) => line[at]!),
            ...getAlignableStrokes(this.model)
              .filter(({ stroke }) => stroke.line !== line)
              .flatMap(({ stroke }) =>
                stroke.line.filter(({ kind }) => kind === 'oncurve')
              ),
          ]
    const aligned = alignPoint(
      place,
      others,
      SNAP_PIXELS / this.canvas.magnification
    )
    this.model.alignmentGuides = aligned.guides
    return aligned.point
  }

  // A handle lines up with its point, the end of a line with the other end.
  private findAxisOrigin(line: StrokeNode[], index: number) {
    if (line[index]!.kind === 'offcurve') {
      return line[index - 1]?.kind === 'oncurve'
        ? line[index - 1]
        : line[index + 1]
    }
    const beside = [line[index - 1], line[index + 1]].filter(Boolean)
    return beside.length === 1 && beside[0]!.kind === 'oncurve'
      ? beside[0]
      : null
  }

  private async dragBox(
    { eventStream, point: start }: Press,
    handle: TransformHandleId
  ) {
    const bounds = this.model.selectionTransformBounds
    const preview = StrokePreview.start(
      this.model,
      this.controller,
      this.canvas
    )
    const glyph = this.model.glyph
    if (!bounds || !preview || !glyph?.glyph.path.getPoint) {
      eventStream.done()
      return
    }
    const indices = parsePointSelection(this.controller.selection)
    const places = new Map(
      indices.map((index) => [index, { ...glyph.glyph.path.getPoint!(index) }])
    )
    const selected = new Set(
      indices.flatMap((index) => {
        const ref = glyph.pointRefs?.[index]
        return ref ? [`${ref.pathId}:${ref.nodeId}`] : []
      })
    )
    const threshold = DRAG_PIXELS / this.canvas.magnification
    let didMove = false
    let updates: Array<{ index: number; x: number; y: number }> = []
    const scale = scaleSelection(
      preview.paths,
      selected,
      useStore.getState().fontData
    )
    await this.follow(eventStream, (event) => {
      const currentPoint = this.localPoint(event)
      didMove ||= BaseTool.shouldInitiateDrag(start, currentPoint, threshold)
      if (!didMove) return
      updates = getTransformScaleUpdate({
        activePointIndices: indices,
        altKey: event.altKey,
        bounds,
        currentPoint,
        handle,
        isProportional: event.shiftKey,
        pathSnapshot: places,
      })
      preview.show(
        scale.preview(
          indices.map((index) => places.get(index)!),
          updates
        )
      )
      this.model.selectionTransformBounds = undefined
      preview.select([...scale.pathIds])
    })
    const isKept = didMove && preview.isCurrent && updates.length > 0
    preview.end({ isKept })
    if (isKept) {
      this.controller.onCommitNodePositions?.(
        preview.glyphId,
        scale.finish(
          indices.map((index) => places.get(index)!),
          updates
        )
      )
    } else {
      this.controller.setSelection(new Set(this.controller.selection))
    }
    this.canvas.requestUpdate()
  }
}
