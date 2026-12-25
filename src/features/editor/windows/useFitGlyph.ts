import { useEffect, useRef, type RefObject } from 'react'
import type { FontData } from '@/domain'
import { consumePendingEditorViewportRect } from '@/features/common/viewTransition/pendingEditorViewport'
import { getCellBox } from '@/features/editor/vertical/column'
import { getFitInsets, getInsets } from '@/features/editor/windows/freeArea'
import { movesFreeArea } from '@/features/editor/windows/partsRules'
import { useWindowStore } from '@/features/editor/windows/windowStore'
import { isWideWindow } from '@/features/editor/windows/windowSize'
import { useStableCallback } from '@/hooks/useStableCallback'
import { getPreviewFrame } from '@/lib/glyph/glyphPreviewData'
import type { CanvasController, PositionedGlyph, Rect } from '@/sceneView'
import { copyView, isSameView } from '@/sceneView/viewport'

const moveBy = (rect: Rect, { x, y }: { x: number; y: number }): Rect => ({
  xMin: rect.xMin + x,
  xMax: rect.xMax + x,
  yMin: rect.yMin + y,
  yMax: rect.yMax + y,
})

// As the overview draws it, but with all of an outline that is larger.
const getGlyphFrame = (
  { glyph, x, y }: PositionedGlyph,
  unitsPerEm: number | undefined
): Rect => {
  const frame = getPreviewFrame(glyph.xAdvance, unitsPerEm)
  const bounds = glyph.path.getControlBounds()
  const margin = 40
  return moveBy(
    bounds
      ? {
          xMin: Math.min(frame.xMin, bounds.xMin - margin),
          xMax: Math.max(frame.xMax, bounds.xMax + margin),
          yMin: Math.min(frame.yMin, bounds.yMin - margin),
          yMax: Math.max(frame.yMax, bounds.yMax + margin),
        }
      : frame,
    { x, y }
  )
}

const getColumnFrame = (glyph: PositionedGlyph): Rect => {
  const box = getCellBox(glyph)
  const margin = (box.yMax - box.yMin) * 0.12
  return {
    xMin: box.xMin - margin,
    xMax: box.xMax + margin,
    yMin: box.yMin - margin,
    yMax: box.yMax + margin,
  }
}

// Fits a character once when it is opened. After that the view is the user's.
export const useFitGlyph = ({
  canvasControllerRef,
  canvasSize,
  fontData,
  glyphId,
  positionedGlyph,
}: {
  canvasControllerRef: RefObject<CanvasController | null>
  canvasSize: { width: number; height: number }
  fontData: FontData | null
  glyphId: string | null
  positionedGlyph: PositionedGlyph | undefined
}) => {
  const openings = useWindowStore((state) => state.openings)
  const fittedOpening = useRef<number | null>(null)
  const fittedView = useRef<CanvasController['viewport'] | null>(null)

  const getFrame = (glyph: PositionedGlyph) =>
    glyph.vertical
      ? getColumnFrame(glyph)
      : getGlyphFrame(glyph, fontData?.unitsPerEm)

  // Clear of the windows, so that opening it need not move the line.
  const isInSight = () => {
    const controller = canvasControllerRef.current
    if (!controller || !positionedGlyph) return false
    const { glyph, x, y } = positionedGlyph
    const bounds = glyph.path.getControlBounds()
    const box = bounds ? moveBy(bounds, { x, y }) : getFrame(positionedGlyph)
    const { xMin, xMax, yMin, yMax } = controller.getViewBox()
    const { top, right, bottom, left } = getInsets({
      width: controller.canvasWidth,
      height: controller.canvasHeight,
    })
    const zoom = controller.magnification
    return (
      box.xMin >= xMin + left / zoom &&
      box.xMax <= xMax - right / zoom &&
      box.yMin >= yMin + bottom / zoom &&
      box.yMax <= yMax - top / zoom
    )
  }

  const fit = useStableCallback((pending: Rect | null = null) => {
    const controller = canvasControllerRef.current
    if (!controller || !positionedGlyph) return
    const frame = pending
      ? moveBy(pending, positionedGlyph)
      : getFrame(positionedGlyph)
    controller.fitRect(
      frame,
      getFitInsets(
        { width: controller.canvasWidth, height: controller.canvasHeight },
        { width: frame.xMax - frame.xMin, height: frame.yMax - frame.yMin }
      )
    )
    fittedView.current = copyView(controller.viewport)
  })

  const fitOpened = useStableCallback((pending: Rect | null) => {
    const { isOpenedInLine } = useWindowStore.getState()
    if (!isOpenedInLine || !isInSight()) fit(pending)
  })

  useEffect(() => {
    if (
      fittedOpening.current === openings ||
      !positionedGlyph ||
      canvasSize.width === 0 ||
      canvasSize.height === 0
    ) {
      return
    }
    fittedOpening.current = openings
    fitOpened(consumePendingEditorViewportRect())
  }, [canvasSize, fitOpened, glyphId, openings, positionedGlyph])

  // The parts can come up or go a moment after their character is opened.
  useEffect(
    () =>
      useWindowStore.subscribe(({ parts }, { parts: before }) => {
        const view = canvasControllerRef.current?.viewport
        const fitted = fittedView.current
        if (
          movesFreeArea(before, parts, !isWideWindow()) &&
          view &&
          fitted &&
          isSameView(view, fitted)
        ) {
          fit()
        }
      }),
    [canvasControllerRef, fit]
  )

  return fit
}
