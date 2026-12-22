import { expect, it } from 'vitest'
import type { GlyphGeometrySample } from '@/lib/qualityCheck/glyphSampling'
import {
  buildSamePartGroups,
  findSamePartDeviations,
} from '@/lib/qualityCheck/samePart'

interface Drawing {
  stroke?: number
  left?: number
  bottom?: number
  height?: number
  length?: number
  isEnclosing?: boolean
}

const makeSample = (
  character: string,
  {
    stroke = 60,
    left = 40,
    bottom = 0,
    height = 800,
    length = 5,
    isEnclosing = false,
  }: Drawing = {}
) =>
  ({
    glyphId: character,
    character,
    advance: 1000,
    ink: { strokeWidth: 60, inkArea: length * 60 * 1000 },
    partSpacing: {
      axis: 'horizontal',
      firstCharacter: '氵',
      secondCharacter: character,
      gapRatio: 0.05,
      overlapRatio: 0,
      strokeWidths: [stroke, 60],
      partBounds: [
        {
          xMin: left,
          xMax: isEnclosing ? 900 : 250,
          yMin: bottom,
          yMax: bottom + height,
        },
        { xMin: 300, xMax: 960, yMin: 0, yMax: 800 },
      ],
    },
  }) as unknown as GlyphGeometrySample

const good = Array.from({ length: 20 }, (_, index) =>
  makeSample(`good${index}`, {
    stroke: 60 + (index % 3) - 1,
    left: 40 + (index % 5) - 2,
  })
)

const compare = (sample: GlyphGeometrySample, others = good) =>
  findSamePartDeviations(
    sample,
    buildSamePartGroups([...others, sample], 1000),
    1000
  )
    .filter(({ zScore }) => Math.abs(zScore) >= 3)
    .map(({ part, measure, zScore }) => [part, measure, Math.sign(zScore)])

it('finds a part that differs from the same part elsewhere', () => {
  expect(compare(makeSample('normal'))).toEqual([])
  expect(compare(makeSample('thin', { stroke: 50 }))).toEqual([
    ['氵', 'stroke', -1],
  ])
  expect(compare(makeSample('inside', { left: 90 }))).toEqual([
    ['氵', 'edge', 1],
  ])
  expect(compare(makeSample('high', { bottom: 60 }))).toEqual([
    ['氵', 'place', 1],
  ])
})

it('does not compare a part that is drawn in another shape', () => {
  expect(
    compare(makeSample('short', { bottom: 300, height: 500, stroke: 50 }))
  ).toEqual([])
})

it('does not expect the usual position in a half enclosed glyph', () => {
  expect(
    compare(makeSample('around', { bottom: 60, isEnclosing: true }))
  ).toEqual([])
})

it('needs enough glyphs that agree with each other', () => {
  const thin = makeSample('thin', { stroke: 50 })
  expect(compare(thin, good.slice(0, 8))).toEqual([])
  const varied = good.map((_, index) =>
    makeSample(`varied${index}`, { stroke: 50 + index })
  )
  expect(compare(makeSample('thin', { stroke: 30 }), varied)).toEqual([])
})

it('expects thinner strokes beside a busier part', () => {
  const lighter = Array.from({ length: 21 }, (_, index) =>
    makeSample(`busy${index}`, { length: 4 + index / 2, stroke: 70 - index })
  )
  expect(
    compare(makeSample('busy', { length: 14, stroke: 50 }), lighter)
  ).toEqual([])
  expect(
    compare(makeSample('simple', { length: 4, stroke: 50 }), lighter)
  ).toEqual([['氵', 'stroke', -1]])
  expect(
    compare(makeSample('busiest', { length: 20, stroke: 20 }), lighter)
  ).toEqual([])
})
