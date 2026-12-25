import { expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import {
  getGlyphBlockLabel,
  getGlyphScriptLabel,
} from '@/lib/glyph/glyphCategories'
import { getGlyphOverviewTree } from '@/lib/glyph/overviewSections'

const glyphOf = (character: string) =>
  ({
    id: character,
    name: character,
    unicodes: [character.codePointAt(0)!.toString(16)],
  }) as unknown as GlyphData

it('knows the characters of the later CJK blocks', () => {
  const labels = [0x20000, 0x2a700, 0x2ceb0, 0x2ebf0, 0x30000, 0x323b0].map(
    (codePoint) => {
      const glyph = glyphOf(String.fromCodePoint(codePoint))
      return [getGlyphScriptLabel(glyph), getGlyphBlockLabel(glyph)]
    }
  )
  expect(labels).toEqual(
    ['B', 'C', 'F', 'I', 'G', 'J'].map((letter) => [
      `CJK Extension ${letter}`,
      `CJK Unified Ideographs Extension ${letter}`,
    ])
  )
  expect(getGlyphScriptLabel(glyphOf('\u{1f600}'))).toBe('Other')
})

it('lists only the blocks that a font has', () => {
  const glyphs = [glyphOf('一'), glyphOf('\u{20000}')]
  const tree = JSON.stringify(getGlyphOverviewTree(glyphs, {}))
  expect(tree).toContain('CJK Extension B')
  expect(tree).not.toContain('CJK Extension C')
})
