import { useEffect, useMemo, useRef, type RefObject } from 'react'
import type { FontData } from '@/domain'
import { getUnitsPerEm } from '@/features/editor/vertical/cell'
import { getCellBox, getColumnCursorY } from '@/features/editor/vertical/column'
import { getFitInsets, getInsets } from '@/features/editor/windows/freeArea'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import type { CanvasController, PositionedGlyph } from '@/sceneView'

// Taken by the buttons at the top and the toolbar at the bottom.
const TOP_ROOM = 64
const BOTTOM_ROOM = 130

const getSize = ({ canvasWidth, canvasHeight }: CanvasController) => ({
  width: canvasWidth,
  height: canvasHeight,
})

// The glyphs whose outlines the line needs.
export const useLineGlyphIds = (
  fontData: FontData | null,
  editorGlyphIds: string[],
  isInColumn: boolean
) =>
  useMemo(
    () =>
      isInColumn
        ? [
            ...editorGlyphIds,
            ...editorGlyphIds.flatMap(
              (glyphId) => findVerticalAlternate(fontData, glyphId) ?? []
            ),
          ]
        : editorGlyphIds,
    [editorGlyphIds, fontData, isInColumn]
  )

const showNeighbours = (
  controller: CanvasController,
  active: PositionedGlyph,
  positionedGlyphs: PositionedGlyph[]
) => {
  const index = positionedGlyphs.indexOf(active)
  const boxes = positionedGlyphs
    .slice(Math.max(0, index - 1), index + 2)
    .map(getCellBox)
  const top = Math.max(...boxes.map(({ yMax }) => yMax))
  const bottom = Math.min(...boxes.map(({ yMin }) => yMin))
  const room = controller.canvasHeight - TOP_ROOM - BOTTOM_ROOM
  const zoom = room / (top - bottom)
  if (boxes.length < 2 || room <= 0 || zoom >= controller.magnification) return
  const xMin = Math.min(...boxes.map((box) => box.xMin))
  const xMax = Math.max(...boxes.map((box) => box.xMax))
  const size = getSize(controller)
  controller.fitRect(
    { xMin, xMax, yMin: bottom, yMax: top },
    getFitInsets(
      size,
      { width: xMax - xMin, height: top - bottom },
      { ...getInsets(size), top: TOP_ROOM, bottom: BOTTOM_ROOM }
    )
  )
}

// Follows the text cursor together with the glyph above it.
const showCursor = (
  controller: CanvasController,
  active: PositionedGlyph,
  cursorY: number
) => {
  const zoom = controller.magnification
  const view = controller.getViewBox()
  const top = view.yMax - TOP_ROOM / zoom
  const bottom = view.yMin + BOTTOM_ROOM / zoom
  const box = getCellBox(active)
  const fits = box.yMax - box.yMin <= top - bottom
  const yMax = fits ? Math.max(box.yMax, cursorY) : cursorY
  const yMin = fits ? Math.min(box.yMin, cursorY) : cursorY
  const move = yMax > top ? yMax - top : yMin < bottom ? yMin - bottom : 0
  if (move !== 0) controller.panBy(0, move * zoom)
}

// Into the middle, as the edges are under buttons and panels.
const getMoveInto = (
  { min, max }: { min: number; max: number },
  view: { min: number; max: number }
) => {
  const isLarger = max - min > view.max - view.min
  const isSeen = isLarger
    ? max > view.min && min < view.max
    : min >= view.min && max <= view.max
  return isSeen ? 0 : (view.min + view.max - min - max) / 2
}

const getLineBox = ({ x, y, glyph }: PositionedGlyph, fontData: FontData) => {
  const { ascender, descender } = fontData.lineMetricsHorizontalLayout ?? {}
  const unitsPerEm = getUnitsPerEm(fontData)
  return {
    xMin: x,
    xMax: x + glyph.xAdvance,
    yMin: y + (descender?.value ?? unitsPerEm * -0.12),
    yMax: y + (ascender?.value ?? unitsPerEm * 0.88),
  }
}

// A line runs elsewhere than a column, so the edited glyph can end up outside.
const showActive = (
  controller: CanvasController,
  box: ReturnType<typeof getCellBox>
) => {
  const zoom = controller.magnification
  const view = controller.getViewBox()
  const { left, right } = getInsets(getSize(controller))
  const moveX = getMoveInto(
    { min: box.xMin, max: box.xMax },
    { min: view.xMin + left / zoom, max: view.xMax - right / zoom }
  )
  const moveY = getMoveInto(
    { min: box.yMin, max: box.yMax },
    { min: view.yMin + BOTTOM_ROOM / zoom, max: view.yMax - TOP_ROOM / zoom }
  )
  if (moveX || moveY) controller.panBy(moveX * zoom, -moveY * zoom)
}

interface Shown {
  cursorIndex: number | null
  length: number
  isInColumn: boolean
  typedGlyphId: string
  glyphId: string | undefined
  index: number
  x: number
  y: number
}

// Lets the line move around the edited glyph, not the glyph under the hand.
export const useColumnViewport = ({
  fontData,
  canvasControllerRef,
  isInColumn,
  activeIndex,
  activeGlyphId,
  cursorIndex,
  positionedGlyph,
  positionedGlyphs,
}: {
  fontData: FontData | null
  canvasControllerRef: RefObject<CanvasController | null>
  isInColumn: boolean
  activeIndex: number
  activeGlyphId: string | null
  // Null while nothing is typed.
  cursorIndex: number | null
  positionedGlyph: PositionedGlyph | undefined
  positionedGlyphs: PositionedGlyph[]
}) => {
  const shownRef = useRef<Shown | null>(null)
  useEffect(() => {
    const before = shownRef.current
    const now =
      positionedGlyph && activeGlyphId
        ? {
            cursorIndex,
            length: positionedGlyphs.length,
            isInColumn,
            typedGlyphId: activeGlyphId,
            glyphId: positionedGlyph.glyphId,
            index: activeIndex,
            x: positionedGlyph.x,
            y: positionedGlyph.y,
          }
        : null
    shownRef.current = now
    const controller = canvasControllerRef.current
    if (!controller || !positionedGlyph || !before || !now || !fontData) {
      return
    }
    const hasTurned = before.isInColumn !== isInColumn
    const isSame = hasTurned
      ? before.typedGlyphId === now.typedGlyphId
      : isInColumn && before.glyphId === now.glyphId
    if (before.index === now.index && isSame) {
      const zoom = controller.magnification
      const move = {
        x: (before.x - now.x) * zoom,
        y: (now.y - before.y) * zoom,
      }
      if (move.x !== 0 || move.y !== 0) controller.panBy(move.x, move.y)
    }
    if (hasTurned) {
      if (isInColumn) {
        showNeighbours(controller, positionedGlyph, positionedGlyphs)
      }
      showActive(
        controller,
        isInColumn
          ? getCellBox(positionedGlyph)
          : getLineBox(positionedGlyph, fontData)
      )
    }
    if (
      isInColumn &&
      cursorIndex !== null &&
      (hasTurned ||
        before.cursorIndex !== cursorIndex ||
        before.length !== now.length)
    ) {
      const cursorY = getColumnCursorY(positionedGlyphs, cursorIndex)
      if (cursorY !== null) showCursor(controller, positionedGlyph, cursorY)
    }
  }, [
    activeGlyphId,
    activeIndex,
    canvasControllerRef,
    cursorIndex,
    fontData,
    isInColumn,
    positionedGlyph,
    positionedGlyphs,
  ])
}
