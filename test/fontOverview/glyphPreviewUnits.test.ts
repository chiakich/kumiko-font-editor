import { expect, it } from 'vitest'
import { buildGlyphPreviewData } from '@/lib/glyph/glyphPreviewData'
import type { GlyphData } from '@/domain'

it('frames a cached preview again when the units per em change', () => {
  const glyph = {
    id: 'A',
    name: 'A',
    unicodes: [],
    activeLayerId: 'm',
    layerOrder: ['m'],
    layers: {
      m: {
        id: 'm',
        name: 'm',
        paths: [],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 0 },
      },
    },
  } as unknown as GlyphData
  const glyphMap = {}

  const before = buildGlyphPreviewData(glyph, glyphMap, 1000)
  const after = buildGlyphPreviewData(glyph, glyphMap, 2000)
  expect(after.flipY).toBe(before.flipY * 2)
  expect(buildGlyphPreviewData(glyph, glyphMap, 1000)).toEqual(before)
})
