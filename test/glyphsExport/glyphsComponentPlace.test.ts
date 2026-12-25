import { expect, it } from 'vitest'
import type { ComponentMatrix } from '@/domain/componentTransform'
import {
  readComponentPlace,
  writeComponentPlace,
} from '@/lib/fontFormats/glyphsComponentPlace'

const matrix = (a: number, b: number, c: number, d: number) => ({
  a,
  b,
  c,
  d,
  e: 0,
  f: 0,
})

const expectSame = (left: ComponentMatrix, right: ComponentMatrix) => {
  for (const key of ['a', 'b', 'c', 'd', 'e', 'f'] as const)
    expect(left[key]).toBeCloseTo(right[key], 4)
}

it('scales, turns, slants and then moves', () => {
  expectSame(
    readComponentPlace([20, 30], { scale: [2, 1], angle: 90, slant: [45, 0] }),
    { a: 2, b: 2, c: -1, d: 0, e: 20, f: 30 }
  )
})

it('writes any component in the fields that Glyphs has', () => {
  for (const turn of [
    matrix(1, 0.2, 0, 1),
    matrix(1, 0.3, 0.2, 0.8),
    matrix(0, 1, 1, 0),
    matrix(0, 0.5, -2, 0.4),
    matrix(-1, 0, 0, 1),
    matrix(-0.6, 0.8, -0.8, -0.6),
  ])
    expectSame(readComponentPlace([0, 0], writeComponentPlace(turn)), turn)
  expect(writeComponentPlace(matrix(1, 0, 0, 1))).toEqual({})
  expect(writeComponentPlace(matrix(-1, 0, 0, 1))).toEqual({ scale: [-1, 1] })
  expect(writeComponentPlace(matrix(0, 1, -1, 0))).toEqual({ angle: 90 })
})
