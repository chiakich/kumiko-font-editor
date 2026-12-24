import type { GlyphLayerData } from '@/domain'
import { getComponentMatrix } from '@/domain/componentTransform'
import { packPaths } from '@/font/packPaths'
import type { Shape } from '@/lib/measure/ink'
import type { Point } from '@/lib/curves/bezier'

export interface YExtent {
  yMin: number
  yMax: number
}

type OutlinePath = Pick<Shape, 'numContours' | 'iterContourSegments'>
type ToHeight = (point: Point) => number

const MAX_DEPTH = 8

const valueAt = (values: number[], t: number): number =>
  values.length === 1
    ? values[0]
    : valueAt(
        values
          .slice(1)
          .map((value, index) => values[index] + (value - values[index]) * t),
        t
      )

// Where a curve turns between its ends.
const findTurns = (values: number[]) => {
  const steps = values.slice(1).map((value, index) => value - values[index])
  if (steps.length === 2) return [steps[0] / (steps[0] - steps[1])]
  if (steps.length !== 3) return []
  const a = steps[0] - 2 * steps[1] + steps[2]
  const b = 2 * (steps[1] - steps[0])
  const c = steps[0]
  if (Math.abs(a) < 1e-9) return [-c / b]
  const root = Math.sqrt(b * b - 4 * a * c)
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)]
}

export const joinExtents = (
  extents: Array<YExtent | null | undefined>
): YExtent | null =>
  extents.reduce<YExtent | null>(
    (total, extent) =>
      total && extent
        ? {
            yMin: Math.min(total.yMin, extent.yMin),
            yMax: Math.max(total.yMax, extent.yMax),
          }
        : (total ?? extent ?? null),
    null
  )

export const getPathExtent = (
  path: OutlinePath,
  toHeight: ToHeight = ({ y }) => y
): YExtent | null => {
  let yMin = Infinity
  let yMax = -Infinity
  for (let contour = 0; contour < path.numContours; contour += 1) {
    for (const { points } of path.iterContourSegments?.(contour) ?? []) {
      const heights = points.map(toHeight)
      const reached = [heights[0], heights.at(-1)!]
      for (const t of findTurns(heights)) {
        if (t > 0 && t < 1) reached.push(valueAt(heights, t))
      }
      yMin = Math.min(yMin, ...reached)
      yMax = Math.max(yMax, ...reached)
    }
  }
  return yMin <= yMax ? { yMin, yMax } : null
}

export type LayerFinder = (glyphId: string) => GlyphLayerData | null | undefined

export const getComponentsExtent = (
  layer: Pick<GlyphLayerData, 'componentRefs'>,
  findLayer: LayerFinder,
  toHeight: ToHeight = ({ y }) => y,
  parents: string[] = []
): YExtent | null =>
  joinExtents(
    layer.componentRefs.map((ref) => {
      const base = findLayer(ref.glyphId)
      if (!base || parents.includes(ref.glyphId) || parents.length > MAX_DEPTH)
        return null
      const { a, b, c, d, e, f } = getComponentMatrix(ref)
      return getLayerExtent(
        base,
        findLayer,
        ({ x, y }) => toHeight({ x: a * x + c * y + e, y: b * x + d * y + f }),
        [...parents, ref.glyphId]
      )
    })
  )

// How far down and up the ink of a glyph reaches.
export const getLayerExtent = (
  layer: Pick<GlyphLayerData, 'paths' | 'componentRefs'>,
  findLayer: LayerFinder,
  toHeight?: ToHeight,
  parents?: string[]
): YExtent | null =>
  joinExtents([
    getPathExtent(packPaths(layer.paths), toHeight),
    getComponentsExtent(layer, findLayer, toHeight, parents),
  ])
