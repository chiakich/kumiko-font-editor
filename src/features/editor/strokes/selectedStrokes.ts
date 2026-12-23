import type { GlyphData } from '@/domain'
import { activeLayer } from '@/domain'
import { getStroke, type Stroke } from '@/lib/strokes/stroke'

export interface SelectedStroke {
  pathId: string
  stroke: Stroke
}

export const listSelectedStrokes = (
  glyph: GlyphData,
  selectedNodeIds: string[]
): SelectedStroke[] => {
  const selected = new Set(selectedNodeIds.map((id) => id.split(':')[0]))
  return activeLayer(glyph).paths.flatMap((path) => {
    const stroke = selected.has(path.id) ? getStroke(path) : null
    return stroke ? [{ pathId: path.id, stroke }] : []
  })
}

// The same list when nothing is missing.
export const selectWholePaths = (
  glyph: GlyphData,
  selectedNodeIds: string[]
) => {
  if (selectedNodeIds.length === 0) return selectedNodeIds
  const selected = new Set(selectedNodeIds)
  const pathIds = new Set(
    listSelectedStrokes(glyph, selectedNodeIds).map(({ pathId }) => pathId)
  )
  const own = activeLayer(glyph)
    .paths.filter(({ id }) => pathIds.has(id))
    .flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
  const others = selectedNodeIds.filter(
    (key) => !pathIds.has(key.split(':')[0]!)
  )
  return own.every((key) => selected.has(key)) &&
    own.length + others.length === selected.size
    ? selectedNodeIds
    : [...others, ...own]
}

export const isStrokeSelected = (
  glyph: GlyphData,
  selectedNodeIds: string[]
) => {
  const [first] = listSelectedStrokes(glyph, selectedNodeIds)
  const path = activeLayer(glyph).paths.find(({ id }) => id === first?.pathId)
  const selected = new Set(selectedNodeIds)
  return Boolean(
    path?.nodes.every(({ id }) => selected.has(`${path.id}:${id}`))
  )
}
