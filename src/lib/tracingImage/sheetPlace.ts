import type { PixelBox } from '@/lib/tracingImage/inkShapes'

// Of one character among the others on its sheet, in usual character sizes.
export interface SheetPlace {
  scale: number
  // From the middle of its cell to the right and up, null when not known.
  x: number | null
  y: number | null
}

export const FULL_SIZE = 0.8
const FARTHEST_OFFSET = 0.35
const FARTHEST_NEIGHBOUR = 3

const longSide = ({ width, height }: PixelBox) => Math.max(width, height)

// The middle of the row or column at this place, from the nearest on each side.
const getMiddle = (
  neighbours: Array<{ along: number; across: number }>,
  size: number
) => {
  const near = neighbours
    .filter(
      ({ along, across }) =>
        Math.abs(across) < size / 2 &&
        Math.abs(along) < size * FARTHEST_NEIGHBOUR
    )
    .sort((a, b) => Math.abs(a.along) - Math.abs(b.along))
  const before = near.find(({ along }) => along < 0)
  const after = near.find(({ along }) => along > 0)
  if (before && after) {
    const share = -before.along / (after.along - before.along)
    return before.across + (after.across - before.across) * share
  }
  return (before ?? after)?.across ?? null
}

export const getSheetPlace = (
  characters: PixelBox[],
  box: PixelBox
): SheetPlace | null => {
  if (characters.length < 2) return null
  const sizes = characters.map(longSide).sort((a, b) => a - b)
  const size = sizes[Math.floor(sizes.length * 0.75)]
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const neighbours = characters
    .filter((other) => longSide(other) >= size * FULL_SIZE)
    .map((other) => ({
      dx: other.x + other.width / 2 - x,
      dy: other.y + other.height / 2 - y,
    }))
    .filter(({ dx, dy }) => Math.hypot(dx, dy) > size / 2)
  const toOffset = (middle: number | null) => {
    if (middle === null || Math.abs(middle) > size * FARTHEST_OFFSET) {
      return null
    }
    return middle / size
  }
  const column = toOffset(
    getMiddle(
      neighbours.map(({ dx, dy }) => ({ along: dy, across: dx })),
      size
    )
  )
  const row = toOffset(
    getMiddle(
      neighbours.map(({ dx, dy }) => ({ along: dx, across: dy })),
      size
    )
  )
  return { scale: longSide(box) / size, x: column && -column, y: row }
}
