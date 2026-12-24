import type { GlyphLayerData, PathData } from '@/domain'
import { DRAWN_ID, findTwins } from '@/lib/strokes/strokeTwins'
import { hasSameOutlines, withNewIds } from '@/store/actions/pathActions'

const asStrokeLayer = ({ paths, metrics }: GlyphLayerData) => ({
  paths,
  width: metrics.width,
})

// Files only number their paths, so p0 in a backup can be another contour than
// p0 in the master. What is the same keeps its id, by which masters pair strokes.
export const withPromotedIds = (
  promoted: GlyphLayerData,
  master: GlyphLayerData | undefined
): PathData[] => {
  const twins = master
    ? findTwins(asStrokeLayer(promoted), asStrokeLayer(master))
    : new Map<string, PathData>()
  const isSameContour = (path: PathData) => {
    const old = master?.paths.find(({ id }) => id === path.id)
    return (
      old !== undefined &&
      (twins.get(path.id) === old || hasSameOutlines([path], [old]))
    )
  }
  return promoted.paths.map((path) =>
    DRAWN_ID.test(path.id) || isSameContour(path)
      ? path
      : withNewIds([path])[0]!
  )
}
