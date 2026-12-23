import type { PathData } from '@/domain'
import {
  offsetGlyphPaths,
  type OutlineOffsetOptions,
} from '@/lib/outlineOffset'
import { drawAlike } from '@/lib/strokes/alikeStrokes'
import { drawStroke, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { readStroke, withoutStroke } from '@/lib/strokes/stroke'

const emboldenStroke = (
  path: PathData,
  distance: number,
  kind: OutlineKind
): PathData | null => {
  const stroke = readStroke(path)
  if (!stroke) return null
  // Both sides move.
  const embolden = (weight: number) => Math.max(1, weight + 2 * distance)
  const { x, y } = stroke.weight
  const weight = { x: embolden(x), y: embolden(y) }
  return drawStroke(path, { ...stroke, weight }, kind)
}

// Moves outlines outwards, and gives strokes another weight instead. These
// come apart from the other paths, which still have them as they were.
export const emboldenPaths = (
  paths: PathData[],
  distance: number,
  options: OutlineOffsetOptions,
  kind: OutlineKind
) => {
  const ids = options.pathIds?.length ? new Set(options.pathIds) : null
  const chosen = paths.filter(({ id }) => !ids || ids.has(id))
  const strokes = chosen.flatMap(
    (path) => emboldenStroke(path, distance, kind) ?? []
  )
  if (strokes.length === 0) {
    return { ...offsetGlyphPaths(paths, distance, options), strokes }
  }
  const isStroke = new Set(strokes.map(({ id }) => id))
  const pathIds = chosen.flatMap(({ id }) => (isStroke.has(id) ? [] : [id]))
  return pathIds.length > 0
    ? { ...offsetGlyphPaths(paths, distance, { ...options, pathIds }), strokes }
    : { paths, rebuilt: false, strokes }
}

// For a new master, which has to keep the points of the one it comes from.
export const emboldenAlike = (
  paths: PathData[],
  distance: number,
  kind: OutlineKind
): PathData[] => {
  const offset = offsetGlyphPaths(paths, distance, { cleanup: false }).paths
  if (offset === paths) return paths
  return paths.map((path, index) => {
    if (!path.stroke) return offset[index]!
    const bolder = emboldenStroke(path, distance, kind)
    const changes = bolder && drawAlike(bolder, [path], kind)
    return !changes || changes.has(path)
      ? withoutStroke(offset[index]!)
      : (changes.get(bolder) ?? bolder)
  })
}
