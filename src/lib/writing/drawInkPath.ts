import { directionOf, distance } from '@/lib/curves/bezier'
import type { Ink, InkPlace } from '@/lib/writing/ink'

// Closer together, the pieces of a long stroke would take too long to fill.
const spreadPlaces = (places: InkPlace[]) => {
  const spread = [places[0]!]
  places.slice(1, -1).forEach((place) => {
    const before = spread.at(-1)!
    const isFar = distance(before, place) >= before.radius * 0.35
    if (isFar || Math.abs(place.radius - before.radius) > 1) spread.push(place)
  })
  return places.length > 1 ? [...spread, places.at(-1)!] : spread
}

// To be filled only: it is made of many pieces that lie over each other.
export const drawInkPath = ({ places: all, cuts }: Ink): Path2D => {
  const path = new Path2D()
  const places = spreadPlaces(all)
  const [first, last] = [places[0]!, places.at(-1)!]
  places.forEach((place, index) => {
    const { x, y, radius } = place
    const isAtCut =
      cuts &&
      (distance(place, first) < radius || distance(place, last) < radius)
    if (!isAtCut) {
      path.moveTo(x + radius, y)
      path.arc(x, y, radius, 0, Math.PI * 2)
    }
    const next = places[index + 1]
    const direction = next && directionOf(place, next)
    if (!direction) return
    const [nx, ny] = [-direction.y, direction.x]
    path.moveTo(x + nx * radius, y + ny * radius)
    path.lineTo(x - nx * radius, y - ny * radius)
    path.lineTo(next.x - nx * next.radius, next.y - ny * next.radius)
    path.lineTo(next.x + nx * next.radius, next.y + ny * next.radius)
    path.closePath()
  })
  return path
}
