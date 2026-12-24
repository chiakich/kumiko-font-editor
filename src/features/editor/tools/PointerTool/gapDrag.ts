import { activeLayer } from '@/domain'
import { makeGapFinder, type GapFinder } from '@/lib/spacing/gapSnap'
import type { PositionedGlyph } from '@/sceneView/SceneView'
import { useStore } from '@/store'

// Only for contours that are dragged as a whole, past others that stay.
export const startGapFinder = (
  positioned: PositionedGlyph | undefined,
  pointIndices: number[]
): GapFinder | undefined => {
  const glyph = useStore.getState().fontData?.glyphs[positioned?.glyphId ?? '']
  if (!glyph) return undefined
  const moving = new Set(
    pointIndices.map((index) => {
      const ref = positioned?.pointRefs?.[index]
      return `${ref?.pathId}:${ref?.nodeId}`
    })
  )
  const { paths } = activeLayer(glyph)
  const whole = paths.filter(({ id, nodes }) =>
    nodes.every((node) => moving.has(`${id}:${node.id}`))
  )
  const count = whole.reduce((sum, { nodes }) => sum + nodes.length, 0)
  const others = paths.filter((path) => !whole.includes(path))
  return count > 0 && count === moving.size && others.length > 0
    ? makeGapFinder(whole, others)
    : undefined
}
