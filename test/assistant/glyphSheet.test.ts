import { expect, it } from 'vitest'
import { buildGlyphSheetSvg } from '@/features/common/assistant/drawGlyphSheet'

const options = { top: 880, bottom: -120, guides: true }
const glyph = (label: string) => ({
  label,
  width: 1000,
  shapes: [{ d: 'M 0 0 L 10 10 Z' }],
})

it('puts glyphs in rows and keeps labels harmless', () => {
  const { svg, width, height } = buildGlyphSheetSvg(
    ['A', '<b>', 'c', 'd', 'e', 'f', 'g'].map(glyph),
    options
  )

  expect([width, height]).toEqual([6 * 220, 2 * 242])
  expect(svg).not.toContain('<b>')
  expect(svg.match(/<rect x="0"/g)).toHaveLength(7)
  expect(
    buildGlyphSheetSvg([glyph('A')], { ...options, guides: false }).svg
  ).not.toContain('<rect x="0"')
})

it('draws all glyphs at one scale and drops characters that XML forbids', () => {
  const { svg } = buildGlyphSheetSvg(
    [glyph('\u0001'), { ...glyph('B'), width: 2000 }],
    options
  )
  const scales = [...svg.matchAll(/matrix\(([\d.]+)/g)].map(
    ([, scale]) => scale
  )

  expect(new Set(scales).size).toBe(1)
  expect(svg).not.toContain('\u0001')
})

it('numbers the pieces and shows an area enlarged', () => {
  const area = { xMin: 400, xMax: 500, yMin: 300, yMax: 400 }
  const { svg } = buildGlyphSheetSvg(
    [
      glyph('A'),
      {
        ...glyph('A'),
        isPale: true,
        view: area,
        marks: [{ x: 450, y: 350, text: '7', kind: 'point' }],
      },
    ],
    options
  )
  const [usual, enlarged] = [...svg.matchAll(/matrix\(([\d.]+)/g)].map(
    ([, scale]) => Number(scale)
  )

  expect(enlarged).toBeGreaterThan(usual! * 5)
  // The middle of the area is in the middle of its cell.
  expect(svg).toMatch(/<circle cx="160" cy="160"/)
  expect(svg).toContain('>7</text>')
})
