import { expect, it } from 'vitest'
import {
  BRUSH_SIZES,
  findSizeStep,
  moveBrushSize,
  readBrushSize,
  resizeBrush,
  stepBrushSize,
} from '@/features/editor/strokes/brushSize'

const MING = { x: 88, y: 12 }

it('reads the size that was chosen and comes back to where it was', () => {
  for (const usual of [MING, { x: 80, y: 60 }, { x: 260, y: 190 }]) {
    let weight = usual
    for (const size of [...BRUSH_SIZES, ...BRUSH_SIZES.toReversed(), 100]) {
      weight = resizeBrush(weight, usual, size)
      expect(readBrushSize(weight, usual)).toBe(size)
    }
    expect(weight).toEqual(usual)
  }
})

it('keeps the proportion of weights that were set by hand', () => {
  const weight = { x: 60, y: 60 }
  expect(resizeBrush(weight, MING, 240)).toEqual({ x: 120, y: 120 })
})

it('takes a step with every key until the end', () => {
  for (const usual of [MING, { x: 5, y: 4 }]) {
    for (const direction of [1, -1] as const) {
      let weight = usual
      let steps = 0
      for (;;) {
        const next = stepBrushSize(weight, usual, direction)
        if (next === weight) break
        expect((next.x - weight.x) * direction).toBeGreaterThanOrEqual(0)
        weight = next
        steps += 1
      }
      expect(steps).toBeGreaterThan(1)
      const end = direction > 0 ? BRUSH_SIZES.at(-1)! : BRUSH_SIZES[0]!
      expect(weight).toEqual(resizeBrush(usual, usual, end))
    }
  }
})

it('steps on from a size between two steps', () => {
  const usual = { x: 100, y: 100 }
  expect(stepBrushSize({ x: 97, y: 97 }, usual, 1)).toEqual(usual)
  expect(stepBrushSize({ x: 97, y: 97 }, usual, -1)).toEqual({ x: 90, y: 90 })
})

it('gets from one end of the slider to the other key by key', () => {
  const usuals = Array.from({ length: 40 }, (_, at) => ({ x: at + 1, y: 15 }))
  for (const usual of [MING, { x: 15, y: 15 }, { x: 19, y: 19 }, ...usuals]) {
    for (const direction of [1, -1] as const) {
      const end = direction > 0 ? BRUSH_SIZES.length - 1 : 0
      let weight = usual
      for (let key = 0; key < BRUSH_SIZES.length; key += 1) {
        const step = findSizeStep(readBrushSize(weight, usual)) + direction
        if (!BRUSH_SIZES[step]) break
        weight = moveBrushSize(weight, usual, step)
      }
      expect(weight).toEqual(resizeBrush(usual, usual, BRUSH_SIZES[end]!))
    }
  }
})
