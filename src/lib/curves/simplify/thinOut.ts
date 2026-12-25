import { cross, directionOf, subtract, type Point } from '@/lib/curves/bezier'

export const farthestFrom = (points: Point[], from: Point, to: Point) => {
  const way = directionOf(from, to)
  let most = 0
  let at = -1
  points.forEach((point, index) => {
    const gap = subtract(point, from)
    const away = way ? Math.abs(cross(way, gap)) : Math.hypot(gap.x, gap.y)
    if (away > most) {
      most = away
      at = index
    }
  })
  return { most, at }
}

// The points that a line with less than so much noise needs (Douglas-Peucker).
export const thinOut = (points: Point[], noise: number): number[] => {
  const kept = [0]
  const visit = (from: number, to: number) => {
    const { most, at } = farthestFrom(
      points.slice(from + 1, to),
      points[from]!,
      points[to]!
    )
    if (most > noise) {
      visit(from, from + 1 + at)
      visit(from + 1 + at, to)
    } else {
      kept.push(to)
    }
  }
  visit(0, points.length - 1)
  return kept
}
