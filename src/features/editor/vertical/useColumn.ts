import { useEffect, useMemo, useRef, type RefObject } from 'react'
import type { FontData } from '@/domain'
import { getCellBox, getColumnCursorY } from '@/features/editor/vertical/column'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import type { CanvasController, PositionedGlyph } from '@/sceneView'

// Taken by the buttons at the top and the toolbar at the bottom.
const TOP_ROOM = 64
const BOTTOM_ROOM = 130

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
  controller.fitRect({
    xMin: Math.min(...boxes.map(({ xMin }) => xMin)),
    xMax: Math.max(...boxes.map(({ xMax }) => xMax)),
    yMin: bottom - BOTTOM_ROOM / zoom,
    yMax: top + TOP_ROOM / zoom,
  })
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
  canvasControllerRef,
  isInColumn,
  activeIndex,
  activeGlyphId,
  cursorIndex,
  positionedGlyph,
  positionedGlyphs,
}: {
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
    if (!controller || !positionedGlyph || !before || !now) return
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
    if (hasTurned && isInColumn) {
      showNeighbours(controller, positionedGlyph, positionedGlyphs)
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
    isInColumn,
    positionedGlyph,
    positionedGlyphs,
  ])
}
