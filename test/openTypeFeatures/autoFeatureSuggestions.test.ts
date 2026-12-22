import { describe, expect, it } from 'vitest'
import { applyAutoFeatureSuggestion } from '@/lib/openTypeFeatures/applySuggestion'
import { buildAutoFeatureSuggestions } from '@/lib/openTypeFeatures/buildAutoFeatureSuggestions'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures/defaults'
import {
  findSuggestion,
  makeFontData,
  makeSuggestions,
  ruleReplacements,
  singleSubstitutionPairs,
} from './openTypeFeatureTestHelpers'

describe('OpenType auto feature suggestions', () => {
  it('routes common and explicit ligatures to the expected features', () => {
    const suggestions = makeSuggestions(
      makeFontData([
        'f',
        'i',
        'l',
        'c',
        't',
        'f_i',
        'f_l',
        'f_f',
        'f_f_i',
        'c_t',
        'c_t.liga',
        'c_t.dlig',
      ])
    )

    expect(
      ruleReplacements(findSuggestion(suggestions, 'liga').lookup)
    ).toEqual(['f_i', 'f_l', 'f_f', 'f_f_i', 'c_t.liga'])
    expect(
      ruleReplacements(findSuggestion(suggestions, 'dlig').lookup)
    ).toEqual(['c_t', 'c_t.dlig'])
  })

  it('builds stylistic set suggestions from ss01 and ss02 suffixes', () => {
    const suggestions = makeSuggestions(
      makeFontData([
        'a',
        'a.ss01',
        'b',
        'b.ss01',
        'ampersand',
        'ampersand.ss02',
      ])
    )

    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'ss01').lookup)
    ).toEqual(['a->a.ss01', 'b->b.ss01'])
    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'ss02').lookup)
    ).toEqual(['ampersand->ampersand.ss02'])
  })

  it('uses unicode metadata for small cap source classification', () => {
    const suggestions = makeSuggestions(
      makeFontData([
        { name: 'smallSource', unicode: '0061' },
        { name: 'capSource', unicode: '0041' },
        'smallSource.sc',
        'capSource.sc',
      ])
    )

    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'smcp').lookup)
    ).toEqual(['smallSource->smallSource.sc'])
    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'c2sc').lookup)
    ).toEqual(['capSource->capSource.sc'])
  })

  it('builds numeral feature suggestions from numeral suffixes', () => {
    const suggestions = makeSuggestions(
      makeFontData([
        'zero',
        'one',
        'zero.osf',
        'one.osf',
        'zero.lf',
        'one.lf',
        'zero.tf',
        'one.tf',
        'zero.pnum',
        'one.pnum',
      ])
    )

    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'onum').lookup)
    ).toEqual(['zero->zero.osf', 'one->one.osf'])
    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'lnum').lookup)
    ).toEqual(['zero->zero.lf', 'one->one.lf'])
    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'tnum').lookup)
    ).toEqual(['zero->zero.tf', 'one->one.tf'])
    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'pnum').lookup)
    ).toEqual(['zero->zero.pnum', 'one->one.pnum'])
  })

  it('suggests vertical forms but not features that only move glyphs', () => {
    const tags = makeSuggestions(
      makeFontData(['comma', 'comma.vert', 'comma.palt', 'comma.alt'])
    ).map((suggestion) => suggestion.featureTag)
    expect(tags).toEqual(['vert'])
  })

  it('stops suggesting accepted rules and adds later ones to them', () => {
    const accept = (
      names: string[],
      state = createEmptyOpenTypeFeaturesState()
    ) =>
      buildAutoFeatureSuggestions(makeFontData(names), state).reduce(
        applyAutoFeatureSuggestion,
        state
      )
    const first = ['a', 'a.ss01']
    const accepted = accept(first)
    expect(buildAutoFeatureSuggestions(makeFontData(first), accepted)).toEqual(
      []
    )

    const extended = accept([...first, 'b', 'b.ss01'], accepted)
    expect(extended.features).toHaveLength(1)
    expect(extended.features[0].entries).toHaveLength(1)
    expect(extended.lookups).toHaveLength(1)
    expect(singleSubstitutionPairs(extended.lookups[0])).toEqual([
      'a->a.ss01',
      'b->b.ss01',
    ])
  })

  it('keeps one rule for a glyph with two spellings of the same form', () => {
    const suggestions = makeSuggestions(
      makeFontData(['zero', 'zero.tf', 'zero.tnum'])
    )
    expect(
      singleSubstitutionPairs(findSuggestion(suggestions, 'tnum').lookup)
    ).toEqual(['zero->zero.tf'])
  })

  it('does not repeat what an imported alternate rule covers', () => {
    const state = createEmptyOpenTypeFeaturesState()
    const [suggestion] = makeSuggestions(makeFontData(['a', 'a.salt']))
    const accepted = applyAutoFeatureSuggestion(state, suggestion)
    const imported = {
      ...accepted,
      lookups: accepted.lookups.map((lookup) => ({
        ...lookup,
        rules: [
          {
            id: 'imported',
            kind: 'alternateSubstitution' as const,
            target: 'a',
            alternates: ['a.salt', 'a.alt'],
            meta: { origin: 'imported' as const },
          },
        ],
      })),
    }
    expect(
      buildAutoFeatureSuggestions(makeFontData(['a', 'a.salt']), imported)
    ).toEqual([])
  })

  it('tells glyphs with Chinese names apart', () => {
    const [{ ruleIds }] = makeSuggestions(
      makeFontData(['永', '永.vert', '一', '一.vert'])
    )
    expect(new Set(ruleIds).size).toBe(2)
  })

  it('adds a form to every script its feature is registered for', () => {
    const state = createEmptyOpenTypeFeaturesState()
    const [suggestion] = makeSuggestions(makeFontData(['comma', 'comma.vert']))
    const accepted = applyAutoFeatureSuggestion(
      {
        ...state,
        lookups: [{ ...suggestion.lookup, id: 'old', rules: [] }],
        features: [
          {
            id: 'vert',
            tag: 'vert',
            isActive: true,
            origin: 'imported',
            entries: [
              {
                id: 'hani',
                script: 'hani',
                language: 'dflt',
                lookupIds: ['old'],
              },
            ],
          },
        ],
      },
      suggestion
    )
    expect(
      accepted.features[0].entries.map(({ script, lookupIds }) => [
        script,
        lookupIds,
      ])
    ).toEqual([
      ['hani', ['old', suggestion.lookup.id]],
      ['DFLT', [suggestion.lookup.id]],
    ])

    const [salt] = makeSuggestions(makeFontData(['a', 'a.salt']))
    expect(
      applyAutoFeatureSuggestion(accepted, salt).features[1].entries.map(
        ({ script }) => script
      )
    ).toEqual(['DFLT', 'hani'])
  })

  it('keeps localized forms to their own language', () => {
    const fontData = makeFontData([
      'i',
      'i.loclTRK',
      'i.loclROM',
      'a',
      'a.ss01',
    ])
    const state = makeSuggestions(fontData).reduce(
      applyAutoFeatureSuggestion,
      createEmptyOpenTypeFeaturesState()
    )
    const lookupById = new Map(state.lookups.map((item) => [item.id, item]))
    const pairsIn = (tag: string) =>
      state.features
        .find((feature) => feature.tag === tag)!
        .entries.map((entry) => [
          `${entry.script}/${entry.language.trim()}`,
          entry.lookupIds.flatMap((id) =>
            singleSubstitutionPairs(lookupById.get(id)!)
          ),
        ])
    expect(pairsIn('locl')).toEqual([
      ['latn/TRK', ['i->i.loclTRK']],
      ['latn/ROM', ['i->i.loclROM']],
    ])
    // Turkish text no longer falls back to DFLT, so ss01 has to be there too.
    expect(pairsIn('ss01')).toEqual(
      ['DFLT/dflt', 'latn/dflt', 'latn/TRK', 'latn/ROM'].map((system) => [
        system,
        ['a->a.ss01'],
      ])
    )
    expect(buildAutoFeatureSuggestions(fontData, state)).toEqual([])
  })
})
