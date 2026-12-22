import { describe, expect, it } from 'vitest'
import { buildFeatureSample } from '@/features/common/openTypeFeatures/utils/featureSpecimen'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { makeFontData } from './openTypeFeatureTestHelpers'

const state = {
  features: [
    {
      id: 'f-vert',
      tag: 'vert',
      isActive: true,
      entries: [
        { id: 'e1', script: 'DFLT', language: 'dflt', lookupIds: ['l1'] },
      ],
    },
    {
      id: 'f-liga',
      tag: 'liga',
      isActive: true,
      entries: [
        { id: 'e2', script: 'DFLT', language: 'dflt', lookupIds: ['l2'] },
      ],
    },
  ],
  lookups: [
    {
      id: 'l1',
      rules: [
        {
          id: 'r1',
          kind: 'singleSubstitution',
          target: { kind: 'class', classId: 'c1' },
          replacement: 'comma.vert',
        },
        {
          id: 'r-extra',
          kind: 'singleSubstitution',
          target: { kind: 'glyph', glyph: 'colon' },
          replacement: 'colon.vert',
        },
      ],
    },
    {
      id: 'l2',
      rules: [
        {
          id: 'r2',
          kind: 'ligatureSubstitution',
          components: ['f', 'i'],
          replacement: 'fi',
        },
      ],
    },
  ],
  glyphClasses: [{ id: 'c1', name: 'punct', glyphs: ['comma', 'period'] }],
} as unknown as OpenTypeFeaturesState

const fontData = makeFontData([
  { name: 'comma', unicode: '002C' },
  { name: 'colon', unicode: '003A' },
  { name: 'f', unicode: '0066' },
  { name: 'i', unicode: '0069' },
  'comma.vert',
  'colon.vert',
  'fi',
])
const sampleOf = (tag: string, overrides = {}) =>
  buildFeatureSample(fontData, { ...state, ...overrides }, tag)

describe('feature sample', () => {
  it('uses text the rules act on, resolving classes', () => {
    expect(sampleOf('vert').text).toBe(',:')
    expect(sampleOf('liga').text).toBe('fi')
  })

  it('names glyphs that have no character', () => {
    const withoutCharacters = makeFontData(['comma', 'colon'])
    expect(buildFeatureSample(withoutCharacters, state, 'vert').text).toBe(
      '/comma /colon '
    )
  })

  it('shows a localized feature in the language it is made for', () => {
    const features = [
      {
        id: 'f-locl',
        tag: 'locl',
        entries: [
          { id: 'a', script: 'latn', language: 'dflt', lookupIds: ['l2'] },
          { id: 'b', script: 'latn', language: 'TRK ', lookupIds: ['l1'] },
        ],
      },
    ]
    expect(sampleOf('locl', { features })).toEqual({
      text: ',:',
      language: { script: 'latn', language: 'TRK ' },
    })
  })

  it('has no text for a feature without rules', () => {
    expect(sampleOf('salt').text).toBe('')
  })
})
