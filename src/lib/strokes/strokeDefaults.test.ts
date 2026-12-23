import { describe, expect, it } from 'vitest'
import type { PathData, StrokeNode } from '@/domain'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import {
  createStroke,
  lengthenStroke,
  suggestEnds,
  suggestWeight,
} from '@/lib/strokes/strokeDefaults'

const lineOf = (...points: Array<[number, number]>): StrokeNode[] =>
  points.map(([x, y]) => ({ kind: 'oncurve', x, y }))

const bar = (id: string, from: [number, number], to: [number, number]) =>
  ({
    id,
    closed: true,
    nodes: [
      [from[0], from[1]],
      [to[0], from[1]],
      [to[0], to[1]],
      [from[0], to[1]],
    ].map(([x, y], index) => ({
      id: `n${index}`,
      kind: 'oncurve',
      segmentType: 'line',
      x,
      y,
    })),
  }) as PathData

// 十 with a stem of 90 and a bar of 60.
const CROSS = [bar('a', [100, 400], [900, 460]), bar('b', [455, 0], [545, 800])]

describe('suggestWeight', () => {
  it('follows the stroke drawn before', () => {
    const drawn = drawStroke(
      { id: 's', closed: true, nodes: [] },
      createStroke(lineOf([0, 0], [500, 0]), { x: 33, y: 22 }, 'square'),
      'cubic'
    )!
    expect(suggestWeight([...CROSS, drawn], 1000, { x: 90, y: 60 })).toEqual({
      x: 33,
      y: 22,
    })
  })

  it('takes the outlines of the character where they are like the font', () => {
    expect(suggestWeight(CROSS, 1000, { x: 100, y: 70 })).toEqual({
      x: 90,
      y: 60,
    })
    expect(suggestWeight(CROSS, 1000, { x: 200, y: 160 })).toEqual({
      x: 200,
      y: 160,
    })
  })

  it('has an answer for an empty font of any size', () => {
    expect(suggestWeight([], 1000, null)).toEqual({ x: 75, y: 65 })
    expect(suggestWeight([], 2000, null)).toEqual({ x: 150, y: 130 })
  })
})

describe('suggestEnds', () => {
  const even = { x: 80, y: 70 }
  const contrast = { x: 90, y: 30 }

  it('leaves strokes of an even font as thick as they are', () => {
    expect(suggestEnds(lineOf([500, 800], [100, 0]), even)).toEqual({
      startWeight: 100,
      endWeight: 100,
    })
  })

  it('lets slanted strokes of a font with contrast end in a point', () => {
    expect(suggestEnds(lineOf([500, 800], [100, 0]), contrast)).toEqual({
      startWeight: 100,
      endWeight: 10,
    })
    expect(suggestEnds(lineOf([500, 800], [900, 0]), contrast)).toEqual({
      startWeight: 20,
      endWeight: 100,
    })
    expect(suggestEnds(lineOf([100, 400], [900, 400]), contrast)).toEqual({
      startWeight: 100,
      endWeight: 100,
    })
  })

  it('asks again when the stroke goes on, unless the user has set them', () => {
    const slanted = createStroke(
      lineOf([500, 800], [100, 0]),
      contrast,
      'square'
    )
    const next: StrokeNode = { kind: 'oncurve', x: 600, y: 0 }
    expect(lengthenStroke(slanted, next).endWeight).toBe(100)
    expect(lengthenStroke({ ...slanted, endWeight: 40 }, next).endWeight).toBe(
      40
    )
  })
})
