import { StrokePreview } from '@/features/editor/strokes/strokePreview'
import type {
  EventStream,
  SceneControllerInterface,
  ToolEvent,
} from '@/features/editor/tools/BaseTool'
import { asyncEventIterator } from '@/features/editor/tools/PointerTool/events'
import { readWholeSelection } from '@/features/editor/wholeShapes/wholeSelection'
import type { PathData } from '@/domain'
import type { Point } from '@/lib/curves/bezier'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import { startTurn, toAngle } from '@/lib/glyph/turnPaths'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

const COARSE_STEP = 15
const DRAG_PIXELS = 3

interface TurnDrag {
  eventStream: EventStream
  start: Point
  localPoint: (event: ToolEvent) => Point
  model: SceneModel
  controller: SceneControllerInterface
  canvas: CanvasController
}

const angleOf = (from: Point, to: Point) =>
  (Math.atan2(from.y - to.y, to.x - from.x) * 180) / Math.PI

// The points can have other numbers once strokes are drawn anew.
const listKeys = (shown: PathData[], turned: ReadonlySet<string>) => {
  const keys = new Set<string>()
  let index = 0
  for (const { id, nodes } of shown) {
    for (let end = index + nodes.length; index < end; index += 1) {
      if (turned.has(id)) keys.add(pointSelectionKey(index))
    }
  }
  return keys
}

export const dragTurn = async ({
  eventStream,
  start,
  localPoint,
  model,
  controller,
  canvas,
}: TurnDrag) => {
  const { paths, isOnlyWhole } = readWholeSelection(model, controller.selection)
  const preview = StrokePreview.start(model, controller, canvas)
  const turn =
    preview && isOnlyWhole
      ? startTurn(
          paths,
          pickOutlineKind(preview.paths, useStore.getState().fontData)
        )
      : null
  if (!preview || !turn) {
    eventStream.done()
    return
  }
  const ids = new Set(paths.map(({ id }) => id))
  let degrees = turn.degrees
  let isStarted = false
  let isEscaped = false
  let last: ToolEvent | undefined
  const show = (event: ToolEvent) => {
    if (isEscaped) return
    const pointer = localPoint(event)
    isStarted ||=
      Math.hypot(pointer.x - start.x, pointer.y - start.y) *
        canvas.magnification >=
      DRAG_PIXELS
    if (!isStarted) return
    const by = angleOf(turn.pivot, pointer) - angleOf(turn.pivot, start)
    const free = turn.degrees + by
    const next = toAngle(
      event.shiftKey ? Math.round(free / COARSE_STEP) * COARSE_STEP : free
    )
    const turned = turn.to(next)
    if (!turned || !preview.isCurrent) return
    degrees = next
    const byId = new Map(turned.map((path) => [path.id, path]))
    const shown = preview.paths.map((path) => byId.get(path.id) ?? path)
    preview.show(shown)
    controller.previewSelection(listKeys(shown, ids))
    model.selectionTransformBounds = undefined
    model.turning = { pivot: turn.pivot, pointer, label: `${degrees}°` }
    canvas.requestUpdate()
  }
  const handleKey = ({ key, altKey, ctrlKey, shiftKey }: KeyboardEvent) => {
    if (key === 'Escape') {
      isEscaped = true
      model.turning = undefined
      preview.end({ isKept: false })
    } else if (last && shiftKey !== last.shiftKey) {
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
    model.turning = undefined
  }
  const isKept =
    !eventStream.isCancelled &&
    !isEscaped &&
    preview.isCurrent &&
    degrees !== turn.degrees &&
    useStore
      .getState()
      .turnPaths(preview.glyphId, [...ids], degrees - turn.degrees)
  preview.end({ isKept })
  canvas.requestUpdate()
}
