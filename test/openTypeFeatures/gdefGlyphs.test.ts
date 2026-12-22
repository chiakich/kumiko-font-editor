import { expect, it, vi } from 'vitest'
import {
  createEmptyOpenTypeFeaturesState,
  generateFea,
} from '@/lib/openTypeFeatures'
import { compileManagedFontFeatures } from '@/lib/openTypeFeatures/compileManagedFontFeatures'
import { importFea } from './openTypeFeatureTestHelpers'

const { compile } = vi.hoisted(() => ({ compile: vi.fn() }))
vi.mock('@/lib/openTypeFeatures/openTypeFeatureCompilerWorkerClient', () => ({
  compileFontWithFeatures: compile,
}))

it('leaves glyphs the font does not have out of GDEF', async () => {
  compile.mockResolvedValue({ fontBuffer: new ArrayBuffer(0) })
  const state = {
    ...createEmptyOpenTypeFeaturesState(),
    ...importFea('feature liga { sub f i by f_i; } liga;'),
    gdef: {
      glyphClasses: { base: ['f', 'gone'], ligature: ['f_i'] },
      ligatureCarets: [
        { glyph: 'gone', carets: [10] },
        { glyph: 'f_i', carets: [20] },
      ],
    },
  }
  await compileManagedFontFeatures(new ArrayBuffer(0), state, {
    kerningGroups: [],
    kerningPairs: [],
    verticalKerningPairs: [],
    availableGlyphIds: new Set(['f', 'i', 'f_i']),
  })
  const [, fea] = compile.mock.lastCall!
  expect(fea).toContain('GlyphClassDef [f], [f_i], , ;')
  expect(fea).toContain('LigatureCaretByPos f_i 20;')
  expect(fea).not.toContain('gone')
})

it('ignores all marks when none are left of the ones a lookup looks at', () => {
  const state = importFea(`
    @MARKS = [acute];
    lookup A { lookupflag UseMarkFilteringSet @MARKS; sub f i by f_i; } A;
    feature liga { lookup A; } liga;`)
  const { text } = generateFea({
    ...state,
    glyphClasses: state.glyphClasses.map((item) => ({ ...item, glyphs: [] })),
  })
  expect(text).toContain('lookupflag IgnoreMarks;')
  expect(text).not.toContain('@MARKS')
})
