import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { getGlyphLayer } from '@/domain/glyphLayer'
import {
  openMark,
  useOutlineMarksStore,
} from '@/features/common/qualityCheck/outlineMarksStore'
import { isOnEditPoint } from '@/features/editor/canvas/utils/isOnEditPoint'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  getMoveIntoView,
  toCanvasPoint,
  toGlyphPoint,
  type CanvasView,
  type Point,
} from '@/features/editor/comments/commentPlaces'
import {
  isReadingTool,
  type useCanvasComments,
} from '@/features/editor/comments/useCanvasComments'
import { isInTag, placeTags } from '@/features/editor/outlineMarks/markPlaces'
import { useShownFaults } from '@/features/editor/outlineMarks/useShownFaults'
import { getInsets } from '@/features/editor/windows/freeArea'
import type { SceneController } from '@/features/editor/tools'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useStore } from '@/store'

// A traced or broken outline can have any number of them.
const MAX_MARKS = 40

const NO_POINTS: Point[] = []

interface UseCanvasOutlineMarksOptions {
  glyphId: string | null
  activeToolId: ToolId
  canvasRef: RefObject<HTMLCanvasElement | null>
  canvasSize: { width: number; height: number }
  comments: Pick<
    ReturnType<typeof useCanvasComments>,
    'isInFront' | 'isPlacing' | 'pins'
  >
  origin: Point | undefined
  sceneControllerRef: RefObject<SceneController | null>
  viewport: CanvasView['viewport']
}

export const useCanvasOutlineMarks = ({
  glyphId,
  activeToolId,
  canvasRef,
  canvasSize,
  comments,
  origin,
  sceneControllerRef,
  viewport,
}: UseCanvasOutlineMarksOptions) => {
  const { isInFront: isInFrontRef, isPlacing, pins } = comments
  const faults = useShownFaults(glyphId)
  const opened = useOutlineMarksStore((state) => state.opened)
  const paths = useStore((state) =>
    glyphId
      ? getGlyphLayer(state.fontData?.glyphs[glyphId], null)?.paths
      : undefined
  )
  const hasPreview = useStore(
    (state) =>
      state.outlinePreview !== null || state.partReplacementPreview !== null
  )
  const [isDragging, setIsDragging] = useState(false)
  const pressed = useRef<{
    faultId: string
    nodeIds: string[]
    segment: ReturnType<typeof useStore.getState>['selectedSegment']
  } | null>(null)

  const { x: originX, y: originY } = origin ?? { x: 0, y: 0 }
  const view = useMemo<CanvasView>(
    () => ({ size: canvasSize, viewport, origin: { x: originX, y: originY } }),
    [canvasSize, originX, originY, viewport]
  )
  const isShown =
    Boolean(origin) &&
    canvasSize.width > 0 &&
    isReadingTool(activeToolId) &&
    !hasPreview &&
    !isDragging

  const openedHere = opened && opened.glyphId === glyphId ? opened : null
  const openedFault =
    faults.find(({ id }) => id === openedHere?.faultId) ?? null
  const shownFaults = useMemo(() => {
    const first = faults.slice(0, MAX_MARKS)
    return openedFault && !first.includes(openedFault)
      ? [...first, openedFault]
      : first
  }, [faults, openedFault])

  const points = useMemo(
    () =>
      shownFaults.length > 0 && paths
        ? paths.flatMap(({ nodes }) => nodes)
        : NO_POINTS,
    [paths, shownFaults]
  )
  // Only what moves the pins, which are placed anew with each pan.
  const pinKey = pins
    .map(({ comment }) => `${comment.x},${comment.y}`)
    .join(' ')
  const sides = useMemo(
    () =>
      placeTags(
        shownFaults.map(({ place }) => place),
        pinKey === ''
          ? NO_POINTS
          : pinKey.split(' ').map((pin) => {
              const [x, y] = pin.split(',').map(Number)
              return { x: x!, y: y! }
            }),
        points,
        viewport.zoom
      ),
    [pinKey, points, shownFaults, viewport.zoom]
  )
  const marks = isShown
    ? shownFaults.map((fault, index) => {
        const point = toCanvasPoint(fault.place, view)
        const side = sides[index]!
        return {
          fault,
          point,
          tag: { x: point.x + side.x, y: point.y + side.y },
          isOpen: fault === openedFault,
        }
      })
    : []
  const openedMark = marks.find(({ isOpen }) => isOpen) ?? null

  const isDrawing = !isReadingTool(activeToolId)
  useEffect(() => {
    useOutlineMarksStore.setState({ isDrawing })
    if (isDrawing) openMark(null)
    return () => useOutlineMarksStore.setState({ isDrawing: false })
  }, [isDrawing])

  // Another glyph, or an undo, must not bring a closed box back.
  const isGone = Boolean(openedHere && paths && !openedFault)
  const isElsewhere = Boolean(opened && glyphId && !openedHere)
  useEffect(() => {
    if (isGone || isElsewhere) openMark(null)
  }, [isElsewhere, isGone])
  useEffect(
    () =>
      useStore.subscribe((state, previous) => {
        if (
          (state.openedComment &&
            state.openedComment !== previous.openedComment) ||
          (state.workspaceView !== previous.workspaceView &&
            state.workspaceView !== 'editor')
        ) {
          openMark(null)
        }
      }),
    []
  )

  // Until the canvas is pressed again, Delete is not meant for the glyph.
  const isBoxOpen = openedMark !== null
  useEffect(() => {
    if (!isBoxOpen) return
    isInFrontRef.current = true
    return () => {
      isInFrontRef.current = useStore.getState().openedComment !== null
    }
  }, [isBoxOpen, isInFrontRef])

  const findMark = (event: PointerEvent) => {
    const controller = sceneControllerRef.current
    if (!controller || isPlacing || marks.length === 0) return null
    const rect = canvasRef.current!.getBoundingClientRect()
    const point = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
    const isTouch = event.pointerType === 'touch'
    const mark = marks.findLast(({ tag }) => isInTag(point, tag, isTouch))
    return mark &&
      (activeToolId === 'hand' ||
        !isOnEditPoint(controller, toGlyphPoint(point, view)))
      ? mark
      : null
  }

  // Called before the tool sees the press.
  const handlePress = useStableCallback((event: PointerEvent) => {
    const mark = event.button === 0 ? findMark(event) : null
    if (!mark) openMark(null)
    const { selectedNodeIds, selectedSegment } = useStore.getState()
    pressed.current = mark && {
      faultId: mark.fault.id,
      nodeIds: selectedNodeIds,
      segment: selectedSegment,
    }
  })

  // Tells whether the click was for a mark.
  const handleClick = useStableCallback(() => {
    const press = pressed.current
    pressed.current = null
    if (!press || !glyphId) return false
    const { openComment, setSelectedNodeIds, setSelectedSegment } =
      useStore.getState()
    setSelectedNodeIds(press.nodeIds)
    setSelectedSegment(press.segment)
    openComment(null)
    openMark({ glyphId, faultId: press.faultId, from: 'canvas' })
    isInFrontRef.current = true
    return true
  })

  const watchPointer = useStableCallback((event: PointerEvent) => {
    const canvas = canvasRef.current
    if (event.buttons > 0) {
      if (
        activeToolId === 'pointer' &&
        sceneControllerRef.current?.isDragging
      ) {
        setIsDragging(true)
      }
    } else if (canvas && findMark(event)) {
      canvas.style.cursor = 'pointer'
    }
  })
  useEffect(() => {
    const canvas = canvasRef.current
    const stop = () => setIsDragging(false)
    canvas?.addEventListener('pointermove', watchPointer)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    return () => {
      canvas?.removeEventListener('pointermove', watchPointer)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
  }, [canvasRef, watchPointer])

  const isFromList = openedMark !== null && openedHere?.from === 'list'
  const reveal = useStableCallback(() => {
    if (!openedMark) return
    const move = getMoveIntoView(
      openedMark.point,
      canvasSize,
      getInsets(canvasSize)
    )
    if (move.x !== 0 || move.y !== 0) {
      sceneControllerRef.current?.canvasController.panBy(move.x, move.y)
    }
  })
  useEffect(() => {
    if (isFromList) reveal()
  }, [isFromList, openedHere, reveal])

  return {
    glyphId,
    marks,
    openedMark,
    isFromList,
    view,
    handlePress,
    handleClick,
  }
}
