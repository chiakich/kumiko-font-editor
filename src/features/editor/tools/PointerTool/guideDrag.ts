import {
  getDistanceToGuideline,
  getGuidelineDirection,
  type GuidelineRef,
} from '@/domain'
import {
  BaseTool,
  type EventStream,
  type SceneControllerInterface,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { HitTestResult } from '@/features/editor/tools/hitTestResult'
import { asyncEventIterator } from '@/features/editor/tools/PointerTool/events'
import type { GuidelineData, SceneModel } from '@/sceneView/types'

type Point = { x: number; y: number }

// Guides lie below everything that can be edited, apart from the inside of a
// contour.
export const findGuideAtPoint = (
  guides: GuidelineData[] | undefined,
  point: Point,
  reach: number,
  hit: HitTestResult
): GuidelineData | null => {
  if (hit.type !== 'empty' && hit.type !== 'contour-interior') return null
  const near = (guides ?? [])
    .map((guide) => ({
      guide,
      distance: Math.abs(getDistanceToGuideline(point, guide)),
    }))
    .filter(({ distance }) => distance <= reach)
    .sort(
      (left, right) =>
        Number(left.guide.locked ?? false) -
          Number(right.guide.locked ?? false) || left.distance - right.distance
    )
  return near[0]?.guide ?? null
}

export const getGuideCursor = ({ angle }: GuidelineData) =>
  ({ horizontal: 'ns-resize', vertical: 'ew-resize', angled: 'move' })[
    getGuidelineDirection(angle)
  ]

export const moveGuide = (guide: GuidelineData, from: Point, to: Point) => {
  const direction = getGuidelineDirection(guide.angle)
  return {
    x:
      direction === 'horizontal'
        ? guide.x
        : Math.round(guide.x + to.x - from.x),
    y: direction === 'vertical' ? guide.y : Math.round(guide.y + to.y - from.y),
  }
}

export const dragGuide = async ({
  guide,
  start,
  eventStream,
  localPoint,
  model,
  controller,
  canvas,
}: {
  guide: GuidelineData
  start: Point
  eventStream: EventStream
  localPoint: (event: ToolEvent) => Point
  model: SceneModel
  controller: SceneControllerInterface
  canvas: CanvasController
}) => {
  const ref: GuidelineRef = {
    scope: guide.scope,
    id: guide.id,
    ownerId: guide.ownerId,
  }
  // Counted on the screen, so that a close look allows small moves.
  const threshold = 3 / canvas.magnification
  const glyphId = model.glyph?.glyphId
  let place: Point | null = null
  let isEscaped = false
  const handleKey = ({ key }: KeyboardEvent) => {
    if (key !== 'Escape') return
    isEscaped = true
    place = null
    model.draggedGuideline = undefined
    canvas.requestUpdate()
  }
  window.addEventListener('keydown', handleKey)
  try {
    for await (const event of asyncEventIterator(eventStream)) {
      const point = localPoint(event)
      if (
        isEscaped ||
        (!place && !BaseTool.shouldInitiateDrag(start, point, threshold))
      ) {
        continue
      }
      place = moveGuide(guide, start, point)
      model.draggedGuideline = { ...ref, ...place }
      canvas.requestUpdate()
    }
  } finally {
    window.removeEventListener('keydown', handleKey)
  }
  model.draggedGuideline = undefined
  if (
    glyphId &&
    place &&
    (place.x !== guide.x || place.y !== guide.y) &&
    // The glyph may have been switched under the pointer.
    model.glyph?.glyphId === glyphId
  ) {
    controller.onMoveGuideline?.(glyphId, ref, place)
  }
  canvas.requestUpdate()
}
