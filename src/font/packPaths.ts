import { getEffectiveNodeType, isOffCurveNode, type PathData } from '@/domain'
import { listQuadraticHandles } from '@/domain/impliedPoints'
import { VarPackedPath } from '@/font/VarPackedPath'

export const packPaths = (paths: PathData[]) =>
  VarPackedPath.fromUnpackedContours(
    paths.map((path) => {
      const isQuadratic = listQuadraticHandles(path)
      return {
        isClosed: path.closed,
        points: path.nodes.map((node, index) => ({
          x: node.x,
          y: node.y,
          type: !isOffCurveNode(node)
            ? ('onCurve' as const)
            : isQuadratic[index]
              ? ('offCurveQuad' as const)
              : ('offCurveCubic' as const),
          smooth: getEffectiveNodeType(path, node) === 'smooth',
        })),
      }
    })
  )
