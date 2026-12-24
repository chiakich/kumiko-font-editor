import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  commentDraftKey,
  getCommentMasterId,
  listNumberedComments,
  MAX_SHOWN_COMMENTS,
} from '@/features/editor/comments/shownComments'
import {
  getMoveIntoView,
  isInPin,
  toCanvasPoint,
  toGlyphPoint,
  type CanvasView,
  type Point,
} from '@/features/editor/comments/commentPlaces'
import type { SceneController } from '@/features/editor/tools'
import { getTransformHandleAtPoint } from '@/features/editor/tools/PointerTool/transform'
import { useStableCallback } from '@/hooks/useStableCallback'
import {
  findStrokeOfPoint,
  findStrokeTarget,
  getEditableStrokes,
  getOnlySelectedStroke,
} from '@/lib/strokes/shownStrokes'
import { isOnTurnKnob } from '@/sceneView/turnKnob'
import { useStore } from '@/store'

// How near a point keeps a press from opening the pin over it.
const POINT_MARGIN = 10

const isOnPoint = (controller: SceneController, point: Point) => {
  const strokes = getEditableStrokes(controller.sceneModel)
  const selected = getOnlySelectedStroke(strokes, controller.selection)
  const { magnification } = controller.canvasController
  const reach = POINT_MARGIN / magnification
  const target =
    selected && findStrokeTarget(selected.stroke, point, reach, magnification)
  if (target?.kind === 'point') return true
  const hit = controller.hitTestAtPoint(point, POINT_MARGIN)
  return (
    (hit.type === 'point' || hit.type === 'handle') &&
    // All of a stroke answers as if it were a point.
    !findStrokeOfPoint(strokes, hit.pointIndex)
  )
}

const isReadingTool = (toolId: ToolId) =>
  toolId === 'pointer' || toolId === 'hand'

interface UseCanvasCommentsOptions {
  glyphId: string | null
  activeToolId: ToolId
  canAdd: boolean
  canvasRef: RefObject<HTMLCanvasElement | null>
  canvasSize: { width: number; height: number }
  // Where the glyph is in the line of text.
  origin: Point | undefined
  sceneControllerRef: RefObject<SceneController | null>
  viewport: CanvasView['viewport']
  onSwitchTool: (toolId: ToolId) => void
  // Ends what only lasts for a while, and tells which tool was in use before.
  settleTool: () => ToolId
}

export const useCanvasComments = ({
  glyphId,
  activeToolId,
  canAdd,
  canvasRef,
  canvasSize,
  origin,
  sceneControllerRef,
  viewport,
  onSwitchTool,
  settleTool,
}: UseCanvasCommentsOptions) => {
  const glyph = useStore((state) =>
    glyphId ? (state.fontData?.glyphs[glyphId] ?? null) : null
  )
  const sources = useStore((state) => state.fontData?.sources)
  const masterId = useStore((state) => getCommentMasterId(state, glyph))
  const showDone = useStore((state) => state.showDoneComments)
  const opened = useStore((state) => state.openedComment)
  const openComment = useStore((state) => state.openComment)
  // The tool to go back to once the place of a new comment was picked.
  const [placing, setPlacing] = useState<{ tool: ToolId } | null>(null)
  if (placing && (activeToolId !== 'hand' || !canAdd)) {
    setPlacing(null)
  }
  const pressed = useRef<{
    commentId: string
    nodeIds: string[]
    segment: ReturnType<typeof useStore.getState>['selectedSegment']
  } | null>(null)

  const { x: originX, y: originY } = origin ?? { x: 0, y: 0 }
  const view = useMemo<CanvasView>(
    () => ({ size: canvasSize, viewport, origin: { x: originX, y: originY } }),
    [canvasSize, originX, originY, viewport]
  )
  const isReady = Boolean(origin && glyph && canvasSize.width > 0)
  const openedHere =
    isReady && opened && opened.glyphId === glyphId ? opened : null

  // Until the canvas is pressed again, Delete is not meant for the glyph.
  const isInFront = useRef(false)
  useEffect(() => {
    isInFront.current = openedHere !== null
  }, [openedHere])

  const all = useMemo(
    () => (glyph ? listNumberedComments(glyph, sources, masterId) : []),
    [glyph, masterId, sources]
  )
  const openedItem =
    all.find(({ comment }) => comment.id === openedHere?.commentId) ?? null
  const pins = isReady
    ? all
        .filter((item) => showDone || !item.comment.done || item === openedItem)
        .slice(0, MAX_SHOWN_COMMENTS)
        .map((item) => ({ ...item, point: toCanvasPoint(item.comment, view) }))
    : []

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const findPin = (event: PointerEvent) => {
    const controller = sceneControllerRef.current
    if (!controller || placing || !isReadingTool(activeToolId)) return null
    const point = pointOf(event)
    const isTouch = event.pointerType === 'touch'
    // The last one is drawn on top.
    const pin = pins.findLast(({ point: place }) =>
      isInPin(point, place, isTouch)
    )
    if (!pin || activeToolId === 'hand' || !canAdd) return pin ?? null
    const local = toGlyphPoint(point, view)
    return isOnPoint(controller, local) ||
      isOnTurnKnob(
        controller.sceneModel,
        controller.canvasController,
        local,
        isTouch
      ) ||
      getTransformHandleAtPoint(
        local,
        controller.sceneModel.selectionTransformBounds,
        controller.canvasController.magnification
      )
      ? null
      : pin
  }

  const addAt = (point: Point) => {
    if (!glyphId || !masterId || !canAdd) return
    openComment({
      glyphId,
      place: { ...toGlyphPoint(point, view), masterId },
      from: 'canvas',
    })
  }

  const stopPlacing = useStableCallback(() => {
    if (!placing) return
    setPlacing(null)
    onSwitchTool(placing.tool)
  })

  // Called before the tool sees the press.
  const handlePress = useStableCallback((event: PointerEvent) => {
    isInFront.current = false
    const pin = event.button === 0 ? findPin(event) : null
    const { selectedNodeIds, selectedSegment } = useStore.getState()
    pressed.current = pin && {
      commentId: pin.comment.id,
      nodeIds: selectedNodeIds,
      segment: selectedSegment,
    }
  })

  // Tells whether the click was for a comment.
  const handleClick = useStableCallback((event: MouseEvent) => {
    if (placing) {
      addAt(pointOf(event))
      stopPlacing()
      return true
    }
    const press = pressed.current
    pressed.current = null
    if (press && glyphId) {
      const { setSelectedNodeIds, setSelectedSegment } = useStore.getState()
      setSelectedNodeIds(press.nodeIds)
      setSelectedSegment(press.segment)
      openComment({ glyphId, commentId: press.commentId, from: 'canvas' })
      return true
    }
    const { commentDrafts } = useStore.getState()
    if (opened?.place && !commentDrafts[commentDraftKey(opened)]?.trim()) {
      openComment(null)
    }
    return false
  })

  const showPinCursor = useStableCallback((event: PointerEvent) => {
    const canvas = canvasRef.current
    if (!canvas || event.buttons > 0) return
    if (placing) canvas.style.cursor = 'crosshair'
    else if (pins.length > 0 && findPin(event)) canvas.style.cursor = 'pointer'
  })

  useEffect(() => {
    const canvas = canvasRef.current
    canvas?.addEventListener('pointermove', showPinCursor)
    return () => canvas?.removeEventListener('pointermove', showPinCursor)
  }, [canvasRef, showPinCursor])

  const isPlacing = placing !== null
  useEffect(() => {
    if (!isPlacing) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stopPlacing()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isPlacing, stopPlacing])

  const reveal = useStableCallback(() => {
    if (!openedItem) return
    const { comment, masterName } = openedItem
    if (masterName !== null) {
      useStore.getState().setActiveMasterId(comment.masterId)
    }
    const move = getMoveIntoView(toCanvasPoint(comment, view), canvasSize)
    if (move.x !== 0 || move.y !== 0) {
      sceneControllerRef.current?.canvasController.panBy(move.x, move.y)
    }
  })
  useEffect(() => {
    if (opened?.from === 'list') reveal()
  }, [opened, reveal])

  return {
    pins,
    opened: openedHere,
    openedItem,
    openedPoint: openedItem
      ? toCanvasPoint(openedItem.comment, view)
      : openedHere?.place
        ? toCanvasPoint(openedHere.place, view)
        : null,
    canvasSize,
    canAdd: canAdd && isReady && masterId !== null,
    isPlacing,
    togglePlacing: () => {
      if (placing) {
        stopPlacing()
        return
      }
      openComment(null)
      const tool = settleTool()
      setPlacing({ tool: tool === 'text' ? 'pointer' : tool })
      onSwitchTool('hand')
    },
    addAt,
    isInFront,
    handlePress,
    handleClick,
  }
}
