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
