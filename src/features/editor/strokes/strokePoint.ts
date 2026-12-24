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
import { addPointAt, makePointSmooth } from '@/lib/strokes/lineEdits'
import {
  addLinePoint,
  findMiddle,
  listPointIndices,
  listSegments,
  measureLine,
  type LinePlace,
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
  const edit = makePointSmooth(index, !stroke.line[index]!.smooth)
  useStore.getState().editStrokeLine(glyphId, pathId, edit)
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

// In the middle of the part after the point, before the last one, or else of
// the longest. Null where all parts are too short.
export const findRoom = (
  line: StrokeNode[],
  activePoint: ActiveStrokePoint | null
) => {
  const parts = listSegments(line).map(({ from, to }, segment) => {
    const part = line.slice(from, to + 1)
    const place = { segment, t: findMiddle(part).t }
    return { to, place, length: measureLine(part) }
  })
  const longest = parts.reduce((best, part) =>
    part.length > best.length + 1 ? part : best
  )
  // Points that the button adds one after the other spread over the line.
  const chosen =
    activePoint && !activePoint.isNew
      ? (parts.find(({ to }) => activePoint.index < to) ?? parts.at(-1)!)
      : longest
  return (
    [chosen, longest].find(({ place }) => addLinePoint(line, place))?.place ??
    null
  )
}

export const addStrokePoint = (
  glyphId: string,
  { pathId, stroke }: SelectedStroke,
  place: Pick<LinePlace, 'segment' | 't'>,
  isNew = false
) => {
  const added = addLinePoint(stroke.line, place)
  if (!added) return
  useStore.getState().editStrokeLine(glyphId, pathId, addPointAt(place))
  setActiveStrokePoint({
    pathId,
    index: added.index,
    count: added.line.length,
    isNew,
  })
}
