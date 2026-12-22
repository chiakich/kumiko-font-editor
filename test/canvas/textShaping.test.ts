import { describe, expect, it } from 'vitest'
import {
  createEmptyOpenTypeFeaturesState,
  type LigatureSubstitutionRule,
} from '@/lib/openTypeFeatures'
import { addGlyphToFeature } from '@/features/common/openTypeFeatures/utils/glyphRules'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import { shapeGlyphRuns } from '@/features/editor/canvas/workspace/layout/textShaping'
import type { FontData } from '@/domain'

describe('text shaping layout', () => {
  it('maps authored ligatures to display glyph runs', () => {
    const empty = createEmptyOpenTypeFeaturesState()
    const added = addGlyphToFeature(empty, 'liga', 'f')!.state
    const [lookup] = added.lookups
    const openTypeFeatures = updateLookupRule(added, lookup.id, {
      ...(lookup.rules[0] as LigatureSubstitutionRule),
      components: ['f', 'i'],
      replacement: 'f_i',
    })
    const fontData = {
      glyphs: {
        f: makeGlyph('f'),
        i: makeGlyph('i'),
        f_i: makeGlyph('f_i'),
      },
      openTypeFeatures,
    } satisfies FontData

    expect(shapeGlyphRuns(fontData, ['f', 'i'])).toEqual([
      {
        glyphId: 'f_i',
        sourceGlyphIds: ['f', 'i'],
        sourceStartIndex: 0,
        sourceLength: 2,
      },
    ])
  })
})

function makeGlyph(id: string) {
  return {
    id,
    name: id,
    paths: [],
    components: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: {
      lsb: 0,
      rsb: 500,
      width: 500,
    },
  }
}
