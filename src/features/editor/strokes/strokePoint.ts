import type { GlyphData } from '@/domain'
import {
  listSelectedStrokes,
  type SelectedStroke,
} from '@/features/editor/strokes/selectedStrokes'
import {
  setActiveStrokePoint,
  type ActiveStrokePoint,
} from '@/features/editor/strokes/strokeState'
import { listPointIndices, toggleLineCorner } from '@/lib/strokes/strokeLine'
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
  // The handles that come with a smooth point move it along in the line.
  const place = listPointIndices(stroke.line).indexOf(index)
  setActiveStrokePoint({
    pathId,
    index: listPointIndices(line)[place]!,
    count: line.length,
  })
}
