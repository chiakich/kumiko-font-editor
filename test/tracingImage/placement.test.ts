import { describe, expect, it } from 'vitest'
import type { StructureBaseline } from '@/lib/qualityCheck/structureMetrics'
import {
  fitInside,
  getFaceBounds,
  placeTracingImage,
  scaleFromCorner,
} from '@/lib/tracingImage/placement'

const face = { xMin: 50, yMin: -50, xMax: 950, yMax: 850 }
const square = { width: 200, height: 200 }

describe('placeTracingImage', () => {
  it('fills the usual face and keeps the proportions', () => {
    expect(placeTracingImage({ width: 400, height: 40 }, { face })).toEqual({
      x: 50,
      y: 355,
      width: 900,
      height: 90,
    })
  })

  it('takes the place of the outline before the reference character', () => {
    const outline = { xMin: 100, yMin: 0, xMax: 900, yMax: 820 }
    const reference = { xMin: 80, yMin: -20, xMax: 920, yMax: 820 }
    expect(placeTracingImage(square, { outline, reference, face })).toEqual(
      fitInside(square, outline)
    )
    expect(placeTracingImage(square, { reference, face })).toEqual(
      fitInside(square, reference)
    )
  })

  it('is not squeezed into the first stroke of an unfinished glyph', () => {
    const outline = { xMin: 470, yMin: 0, xMax: 530, yMax: 800 }
    expect(placeTracingImage(square, { outline, face })).toEqual(
      fitInside(square, face)
    )
  })

  it('stays where the last picture was put', () => {
    const previous = { x: 100, y: 0, width: 600, height: 600 }
    expect(placeTracingImage(square, { previous, face })).toEqual(previous)
  })
})

it('takes the face from the margins of the font, or leaves some room', () => {
  const body = { top: 880, bottom: -120 }
  expect(getFaceBounds(1000, body)).toEqual({
    xMin: 80,
    yMin: -40,
    xMax: 920,
    yMax: 800,
  })
  const side = (mode: number) => ({ framing: { mode }, branching: null })
  const baseline = {
    sides: { left: side(40), right: side(60), top: side(30), bottom: side(20) },
  } as unknown as StructureBaseline
  expect(getFaceBounds(1000, body, baseline)).toEqual({
    xMin: 40,
    yMin: -100,
    xMax: 940,
    yMax: 850,
  })
})

describe('scaleFromCorner', () => {
  const box = { x: 100, y: 0, width: 400, height: 200 }

  it.each([
    ['ne', { x: 700, y: 300 }, { x: 100, y: 0, width: 600, height: 300 }],
    ['nw', { x: 300, y: 100 }, { x: 300, y: 0, width: 200, height: 100 }],
    ['se', { x: 300, y: 100 }, { x: 100, y: 100, width: 200, height: 100 }],
    ['sw', { x: -300, y: -200 }, { x: -300, y: -200, width: 800, height: 400 }],
  ] as const)('keeps the corner across from %s', (corner, pointer, result) => {
    expect(scaleFromCorner(box, corner, pointer)).toEqual(result)
  })

  it('never turns the picture inside out', () => {
    const { width, height } = scaleFromCorner(box, 'ne', { x: -900, y: -900 })
    expect(width).toBeCloseTo(20)
    expect(height).toBeCloseTo(10)
  })
})
