import type { FontData, PathData, PathNode } from '@/domain'
import type { NodePositionUpdate } from '@/features/common/transform/utils/transformGeometry'
import { showResizeNote } from '@/features/editor/resize/showResizeNote'
import { countNodes } from '@/lib/components/partScaling/stems'
import {
  findSelectedPart,
  readScaling,
  resizePart,
  scalePaths,
} from '@/lib/components/partResize'
import type { AlignTransform } from '@/lib/components/componentAssembly'
import type { Point } from '@/lib/curves/bezier'
import { getKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'
import { followMove, pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { getStroke } from '@/lib/strokes/stroke'

const MAX_LIVE_NODES = 80

// Scales a selection with strokes in it: these keep their weight whatever is
// set for other outlines.
export const scaleSelection = (
  paths: PathData[],
  selected: Set<string>,
  font: FontData | null
) => {
  const kind = pickOutlineKind(paths, font)
  const keyOf = (path: PathData, node: PathNode) => `${path.id}:${node.id}`
  const isStroke = (path: PathData) => getStroke(path) !== null
  const { paths: touched } = findSelectedPart(paths, selected)
  const strokes = touched.filter(isStroke)
  const others = touched.filter((path) => !isStroke(path))
  const keepsWeight =
    getKeepsStrokeWeight() &&
    others.length > 0 &&
    findSelectedPart(others, selected).blocker === null

  const scaleOthers = (scaling: AlignTransform, isLast: boolean) => {
    if (keepsWeight && (isLast || countNodes(others) <= MAX_LIVE_NODES)) {
      const { paths: resized, note } = resizePart(others, scaling)
      if (isLast) showResizeNote(note)
      return resized
    }
    return scalePaths(others, scaling).map((path, index) => ({
      ...path,
      nodes: path.nodes.map((node, at) => {
        const before = others[index]!.nodes[at]!
        return selected.has(keyOf(path, before)) ? node : before
      }),
    }))
  }

  const toUpdates = (moved: PathData[]): NodePositionUpdate[] =>
    moved.flatMap((path) =>
      path.nodes.map((node) => ({
        pathId: path.id,
        nodeId: node.id,
        newPos: { x: node.x, y: node.y },
      }))
    )

  return {
    pathIds: new Set(touched.map(({ id }) => id)),
    preview: (before: Point[], after: Point[]): PathData[] => {
      const scaling = readScaling(before, after)
      const scaled = scalePaths(strokes, scaling)
      const shown = new Map(
        [
          ...scaleOthers(scaling, false),
          ...strokes.map(
            (path, index) =>
              followMove(path, scaled[index]!.nodes, kind) ?? scaled[index]!
          ),
        ].map((path) => [path.id, path])
      )
      return paths.map((path) => shown.get(path.id) ?? path)
    },
    // The store draws the strokes anew from where their points would go.
    finish: (before: Point[], after: Point[]): NodePositionUpdate[] => {
      const scaling = readScaling(before, after)
      return toUpdates([
        ...scalePaths(strokes, scaling),
        ...scaleOthers(scaling, true),
      ])
    },
  }
}
