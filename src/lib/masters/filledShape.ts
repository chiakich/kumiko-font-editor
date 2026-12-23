import type { PathData } from '@/domain'
import { tracePoints, type Point } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'

const CURVE_STEPS = 6
const ASIDE = 0.05

const trace = (path: PathData): Point[] => {
  const contour = readContour(path)
  return contour
    ? contour.segments.flatMap((_, index) =>
        listCurves(contour, index).flatMap((curve) =>
          (curve.length > 2 ? tracePoints(curve, CURVE_STEPS) : curve).slice(
            0,
            -1
          )
        )
      )
    : []
}

const windingAround = ({ x, y }: Point, outline: Point[]) => {
  let winding = 0
  outline.forEach((from, index) => {
    const to = outline[(index + 1) % outline.length]!
    if (from.y > y === to.y > y) return
    const at = from.x + ((y - from.y) * (to.x - from.x)) / (to.y - from.y)
    if (at > x) winding += to.y > from.y ? 1 : -1
  })
  return winding
}

// Where the way from one point to the next crosses any outline.
const listCrossings = (from: Point, to: Point, outlines: Point[][]) => {
  const way = { x: to.x - from.x, y: to.y - from.y }
  const crossings: number[] = []
  for (const outline of outlines) {
    outline.forEach((start, index) => {
      const end = outline[(index + 1) % outline.length]!
      const sideOf = ({ x, y }: Point) =>
        way.x * (y - from.y) - way.y * (x - from.x)
      const [startSide, endSide] = [sideOf(start), sideOf(end)]
      if (startSide > 0 === endSide > 0) return
      const part = startSide / (startSide - endSide)
      const x = start.x + (end.x - start.x) * part - from.x
      const y = start.y + (end.y - start.y) * part - from.y
      const t = (x * way.x + y * way.y) / (way.x ** 2 + way.y ** 2)
      if (t > 0 && t < 1) crossings.push(t)
    })
  }
  return [0, ...crossings.toSorted((a, b) => a - b), 1]
}

// Whether the same places are filled when some of the contours run the other
// way. Looks at both sides of all outlines, as every area lies along one.
export const isFilledAlike = (paths: PathData[], isTurned: boolean[]) => {
  const outlines = paths.map((path) => (path.closed ? trace(path) : []))
  const isSame = (point: Point) => {
    let [before, after] = [0, 0]
    outlines.forEach((outline, index) => {
      const winding = windingAround(point, outline)
      before += winding
      after += isTurned[index] ? -winding : winding
    })
    return (before === 0) === (after === 0)
  }
  return outlines.every((outline) =>
    outline.every((from, index) => {
      const to = outline[(index + 1) % outline.length]!
      const way = { x: to.x - from.x, y: to.y - from.y }
      const length = Math.hypot(way.x, way.y)
      if (length === 0) return true
      const aside = {
        x: (-way.y / length) * ASIDE,
        y: (way.x / length) * ASIDE,
      }
      const crossings = listCrossings(from, to, outlines)
      return crossings.slice(1).every((end, piece) => {
        const start = crossings[piece]!
        // What is smaller than this cannot be seen.
        if ((end - start) * length < 2 * ASIDE) return true
        const t = (start + end) / 2
        const [x, y] = [from.x + way.x * t, from.y + way.y * t]
        return (
          isSame({ x: x + aside.x, y: y + aside.y }) &&
          isSame({ x: x - aside.x, y: y - aside.y })
        )
      })
    })
  )
}
