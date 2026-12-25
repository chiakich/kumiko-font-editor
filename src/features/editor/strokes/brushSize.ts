import { clampWeight } from '@/features/editor/strokes/changeWeight'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'

// In percent of what is usual, closer together where the eye sees a small
// change.
export const BRUSH_SIZES = [
  35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120,
  130, 140, 150, 160, 180, 200, 225, 250, 300,
]
const USUAL = BRUSH_SIZES.indexOf(100)
// The steps of the slider are too fine for a key.
const KEY_SIZES = BRUSH_SIZES.filter(
  (_, index) =>
    (index - USUAL) % 2 === 0 || index % (BRUSH_SIZES.length - 1) === 0
)

const isSame = (one: StrokeWeight, other: StrokeWeight) =>
  one.x === other.x && one.y === other.y

const scale = ({ x, y }: StrokeWeight, percent: number): StrokeWeight => ({
  x: clampWeight((x * percent) / 100),
  y: clampWeight((y * percent) / 100),
})

const sizeOf = (weight: StrokeWeight, usual: StrokeWeight) =>
  (100 * (weight.x + weight.y)) / (usual.x + usual.y)

const nearestTo = (size: number, sizes: number[]) =>
  sizes.reduce((best, other) =>
    Math.abs(Math.log(other / size)) < Math.abs(Math.log(best / size))
      ? other
      : best
  )

const listUsualSizes = (weight: StrokeWeight, usual: StrokeWeight) =>
  BRUSH_SIZES.filter((size) =>
    isSame(size === 100 ? usual : scale(usual, size), weight)
  )

// Rounded weights would give 109 where 110 was chosen.
export const readBrushSize = (weight: StrokeWeight, usual: StrokeWeight) => {
  const size = sizeOf(weight, usual)
  const same = listUsualSizes(weight, usual)
  return same.length > 0 ? nearestTo(size, same) : size
}

export const findSizeStep = (size: number) =>
  BRUSH_SIZES.indexOf(nearestTo(size, BRUSH_SIZES))

// Both weights together. One that was only resized is always taken from the
// usual one, so that rounding does not add up.
export const resizeBrush = (
  weight: StrokeWeight,
  usual: StrokeWeight,
  size: number
): StrokeWeight => {
  if (listUsualSizes(weight, usual).length === 0) {
    return scale(weight, (100 * size) / sizeOf(weight, usual))
  }
  return size === 100 ? usual : scale(usual, size)
}

// Of a thin brush, a small step can round to what it is.
const takeFirstChange = (
  weight: StrokeWeight,
  usual: StrokeWeight,
  sizes: number[]
) =>
  sizes
    .map((size) => resizeBrush(weight, usual, size))
    .find((other) => !isSame(other, weight)) ?? weight

export const stepBrushSize = (
  weight: StrokeWeight,
  usual: StrokeWeight,
  direction: 1 | -1
): StrokeWeight => {
  const size = readBrushSize(weight, usual)
  const sizes = KEY_SIZES.filter((other) => (other - size) * direction > 0)
  if (direction < 0) sizes.reverse()
  return takeFirstChange(weight, usual, sizes)
}

// To one of the steps of the slider, or on from there the same way.
export const moveBrushSize = (
  weight: StrokeWeight,
  usual: StrokeWeight,
  step: number
): StrokeWeight =>
  takeFirstChange(
    weight,
    usual,
    step < findSizeStep(readBrushSize(weight, usual))
      ? BRUSH_SIZES.slice(0, step + 1).reverse()
      : BRUSH_SIZES.slice(step)
  )
