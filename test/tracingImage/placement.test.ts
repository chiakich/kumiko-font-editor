import { describe, expect, it } from 'vitest'
import type { StructureBaseline } from '@/lib/qualityCheck/structureMetrics'
import {
  fitInside,
  getFaceBounds,
  placeTracingImage,
  scaleFromCorner,
  type Bounds,
} from '@/lib/tracingImage/placement'
import { getSheetPlace, type SheetPlace } from '@/lib/tracingImage/sheetPlace'
import { getUsualPlace } from '@/lib/tracingImage/usualPlace'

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

  it('stays where the last picture was put, unless that was another shape', () => {
    const previous = { x: 100, y: 0, width: 600, height: 600 }
    expect(placeTracingImage(square, { previous, face })).toEqual(previous)
    const bar = { width: 400, height: 40 }
    expect(placeTracingImage(bar, { previous, face })).toEqual(
      fitInside(bar, face)
    )
  })

  it('keeps small characters as small as on the sheet, and where they sat', () => {
    const place = (sheet: SheetPlace, usual?: Bounds) =>
      placeTracingImage(square, { face, sheet, usual })
    expect(place({ scale: 0.5, x: null, y: null })).toEqual({
      x: 275,
      y: 175,
      width: 450,
      height: 450,
    })
    expect(place({ scale: 0.2, x: 0.1, y: 0.3 })).toEqual({
      x: 500,
      y: 580,
      width: 180,
      height: 180,
    })
    // Never over the edge of the face.
    expect(place({ scale: 0.7, x: 0, y: -0.3 }).y).toBe(face.yMin)
    // Handwriting is not even, so nearly full characters are full.
    expect(place({ scale: 0.85, x: 0.1, y: 0 })).toEqual(
      fitInside(square, face)
    )
  })

  it('gives a picture of a small character alone its usual place', () => {
    const usual = { xMin: 400, yMin: 300, xMax: 600, yMax: 500 }
    expect(placeTracingImage(square, { face, usual })).toEqual({
      x: 400,
      y: 300,
      width: 200,
      height: 200,
    })
    // The largest comma on a sheet of commas.
    const sheet = { scale: 1, x: 0, y: 0 }
    expect(placeTracingImage(square, { face, usual, sheet }).width).toBe(200)
    expect(
      placeTracingImage(square, {
        face,
        usual,
        sheet: { ...sheet, scale: 0.7 },
      }).width
    ).toBe(200)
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

describe('getSheetPlace', () => {
  const cell = (column: number, row: number, tilt = 0) => ({
    x: column * 150,
    y: row * 150 + column * tilt,
    width: 100,
    height: 100,
  })

  it('tells the size and the place in the cell from the neighbours', () => {
    const dot = { x: 180, y: 160, width: 20, height: 20 }
    const characters = [0, 1, 2].flatMap((row) =>
      [0, 1, 2].map((column) =>
        row === 1 && column === 1 ? dot : cell(column, row)
      )
    )
    expect(getSheetPlace(characters, dot)).toEqual({
      scale: 0.2,
      x: -0.1,
      y: 0.3,
    })
  })

  it('follows a row that runs uphill and does not guess the column', () => {
    const small = { x: 175, y: 45, width: 50, height: 50 }
    const place = getSheetPlace([cell(0, 0, 20), small, cell(2, 0, 20)], small)
    expect(place).toEqual({ scale: 0.5, x: null, y: 0 })
  })

  it('knows nothing from one character alone', () => {
    expect(getSheetPlace([cell(0, 0)], cell(0, 0))).toBeNull()
  })
})

describe('getUsualPlace', () => {
  // Left, right, ascent and descent of a font of the system.
  const drawn: Record<string, number[]> = {
    丶: [-400, 600, 500, -300],
    一: [-50, 950, 450, -350],
    國: [-50, 950, 850, 50],
    永: [-50, 950, 850, 50],
    東: [-50, 950, 850, 50],
    '，': [-100, 250, 100, 100],
  }
  const context = {
    measureText: (text: string) => {
      const [left, right, ascent, descent] = drawn[text] ?? [0, 500, 700, 0]
      return {
        width: 1000,
        actualBoundingBoxLeft: left,
        actualBoundingBoxRight: right,
        actualBoundingBoxAscent: ascent,
        actualBoundingBoxDescent: descent,
      }
    },
  } as unknown as CanvasRenderingContext2D
  const find = (character: string, isHan = true) =>
    getUsualPlace(
      character,
      {
        isHan,
        face: { xMin: 100, yMin: 0, xMax: 1000, yMax: 900 },
        advance: 1000,
        unitsPerEm: 1000,
      },
      context
    )

  it('puts a dot into the face of this font', () => {
    expect(Object.values(find('丶')!).map(Math.round)).toEqual([
      450, 650, 350, 550,
    ])
  })

  it('leaves full characters and unknown ones to the face', () => {
    expect(find('一')).toBeNull()
    expect(find('永')).toBeNull()
    expect(find('𪚥')).toBeNull()
  })

  it('puts punctuation where it sits in the em box', () => {
    expect(Object.values(find('，', false)!).map(Math.round)).toEqual([
      100, 250, -100, 100,
    ])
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
