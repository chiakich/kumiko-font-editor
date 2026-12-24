import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { listOtherMasters } from '@/font/fittingLayers'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { getStroke } from '@/lib/strokes/stroke'

export type ContourPairs = [own: PathData[], theirs: PathData[]]

// Without the strokes, whose points are not drawn but follow from their centre
// line in each master.
export const pairContours = (
  own: PathData[],
  theirs: PathData[]
): ContourPairs | null => {
  if (own.length !== theirs.length) return null
  const isDrawn = own.map(
    (path, index) => !getStroke(path) && !getStroke(theirs[index]!)
  )
  return [
    own.filter((_, index) => isDrawn[index]),
    theirs.filter((_, index) => isDrawn[index]),
  ]
}

export const areLayersAlike = (own: GlyphLayerData, other: GlyphLayerData) => {
  const pairs = pairContours(own.paths, other.paths)
  return (
    pairs !== null &&
    haveCompatiblePaths(
      { ...own, paths: pairs[0] },
      { ...other, paths: pairs[1] }
    )
  )
}

// The other masters that an edit of this one is made in as well.
export const listAlikeMasters = (
  font: Pick<FontData, 'axes' | 'sources'>,
  glyph: GlyphData,
  layer: GlyphLayerData
) =>
  listOtherMasters(font, glyph, layer).filter((other) =>
    areLayersAlike(layer, other)
  )
