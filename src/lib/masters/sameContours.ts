import type { GlyphLayerData, PathData } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { doPathsMatch } from '@/lib/masters/repairMasters'
import { getStroke } from '@/lib/strokes/stroke'
import { findTwins } from '@/lib/strokes/strokeTwins'

const readLayer = ({ paths, metrics }: GlyphLayerData) => ({
  paths,
  width: metrics.width,
})

export interface SameContours {
  // Whether the masters went together before.
  areAlike: boolean
  // In the order asked for. Null when any of them is in doubt.
  paths: PathData[] | null
}

// The same contours in another master. Strokes are found by their centre line,
// as their points differ.
export const findSameContours = (
  layer: GlyphLayerData,
  other: GlyphLayerData,
  wanted: PathData[]
): SameContours => {
  if (layer.paths.length !== other.paths.length) {
    return { areAlike: false, paths: null }
  }
  const isDrawn = (_: PathData, index: number) =>
    !getStroke(layer.paths[index]!) && !getStroke(other.paths[index]!)
  const own = layer.paths.filter(isDrawn)
  const theirs = other.paths.filter(isDrawn)
  const areAlike = haveCompatiblePaths(
    { ...layer, paths: own },
    { ...other, paths: theirs }
  )
  const twins = findTwins(readLayer(layer), readLayer(other))
  const drawn =
    areAlike && doPathsMatch(own, theirs)
      ? new Map(own.map((path, index) => [path, theirs[index]!]))
      : new Map<PathData, PathData>()
  const found = wanted.flatMap(
    (path) => (getStroke(path) ? twins.get(path.id) : drawn.get(path)) ?? []
  )
  return {
    areAlike,
    paths: found.length === wanted.length ? found : null,
  }
}
