import type { GlyphData, StrokeNode } from '@/domain'
import {
  listSelectedStrokes,
  type SelectedStroke,
} from '@/features/editor/strokes/selectedStrokes'
import {
  setActiveStrokePoint,
  useStrokeState,
  type ActiveStrokePoint,
} from '@/features/editor/strokes/strokeState'
import { distance } from '@/lib/curves/bezier'
import {
  addLinePoint,
  listPointIndices,
  listSegments,
  toggleLineCorner,
} from '@/lib/strokes/strokeLine'
import { useStore } from '@/store'

export const findActivePoint = (
  glyph: GlyphData,
  selectedNodeIds: string[],
  activePoint: ActiveStrokePoint | null
) => {
  if (!activePoint) return null
  const [selected, ...others] = listSelectedStrokes(glyph, selectedNodeIds)
  return selected?.pathId === activePoint.pathId &&
    others.length === 0 &&
    selected.stroke.line.length === activePoint.count
    ? { ...selected, index: activePoint.index }
    : null
}

// Whether what can be done with one point is asked for.
export const useIsPointActive = (glyphId: string) => {
  const activePoint = useStrokeState((state) => state.activePoint)
  return useStore(({ fontData, selectedNodeIds }) => {
    const glyph = activePoint && fontData?.glyphs[glyphId]
    return Boolean(
      glyph && findActivePoint(glyph, selectedNodeIds, activePoint)
    )
  })
}

export const toggleStrokeCorner = (
  glyphId: string,
  { pathId, stroke }: SelectedStroke,
  index: number
) => {
  const line = toggleLineCorner(stroke.line, index)
  if (line === stroke.line) return
  useStore
    .getState()
    .updateStrokes(glyphId, [{ pathId, stroke: { ...stroke, line } }])
}

// Handles that come or go, also by undo, move the point along in the line.
export const followActivePoint = (before: GlyphData, after: GlyphData) => {
  const { activePoint } = useStrokeState.getState()
  if (!activePoint) return
  const { pathId, index, count } = activePoint
  const [old, line] = [before, after].map(
    (glyph) => listSelectedStrokes(glyph, [pathId])[0]?.stroke.line
  )
  if (!old || !line || old.length !== count || line.length === count) return
  const points = listPointIndices(line)
  const place = listPointIndices(old).indexOf(index)
  const isSame = place >= 0 && points.length === listPointIndices(old).length
  setActiveStrokePoint(
    isSame ? { pathId, index: points[place]!, count: line.length } : null
  )
}

// The segment after the point, before the last one, or else the longest.
const pickSegment = (line: StrokeNode[], index: number | null) => {
  const segments = listSegments(line)
  if (index !== null) {
    const at = segments.findIndex(({ to }) => index < to)
    return at < 0 ? segments.length - 1 : at
  }
  const lengths = segments.map(({ curve }) =>
    distance(curve[0]!, curve.at(-1)!)
  )
  return lengths.indexOf(Math.max(...lengths))
}

export const addStrokePoint = (
  glyphId: string,
  { pathId, stroke }: SelectedStroke,
  index: number | null
) => {
  const added = addLinePoint(stroke.line, {
    segment: pickSegment(stroke.line, index),
    t: 0.5,
  })
  useStore
    .getState()
    .updateStrokes(glyphId, [
      { pathId, stroke: { ...stroke, line: added.line } },
    ])
  setActiveStrokePoint({
    pathId,
    index: added.index,
    count: added.line.length,
  })
}
