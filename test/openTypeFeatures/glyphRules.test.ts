import { expect, it } from 'vitest'
import {
  createEmptyOpenTypeFeaturesState,
  generateFea,
  type ContextualRule,
  type OpenTypeFeaturesState,
  type PairPositioningRule,
} from '@/lib/openTypeFeatures'
import { setContextInput } from '@/features/common/openTypeFeatures/utils/contextRuleEdit'
import { deleteLookupRule } from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import {
  addGlyphToFeature,
  addPairException,
  listGlyphFeatures,
  listOrphanedGlyphs,
  listTagsForGlyph,
} from '@/features/common/openTypeFeatures/utils/glyphRules'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import { importFea, makeFontData } from './openTypeFeatureTestHelpers'

const tagsOf = (state: OpenTypeFeaturesState, glyphId: string) =>
  listGlyphFeatures(state, glyphId).map(({ feature }) => feature.tag)

it('finds a glyph by name, in classes, among marks and as a result', () => {
  const state = importFea(`
    @ROUND = [o e];
    markClass acute <anchor 0 0> @TOP;
    feature liga { sub f i by f_i; } liga;
    feature kern { pos T @ROUND -40; } kern;
    feature mark { pos base a <anchor 200 100> mark @TOP; } mark;
    feature aalt { sub f by f.alt; } aalt;
  `)
  expect(tagsOf(state, 'f_i')).toEqual(['liga'])
  expect(tagsOf(state, 'f')).toEqual(['liga'])
  expect(tagsOf(state, 'e')).toEqual(['kern'])
  expect(tagsOf(state, 'acute')).toEqual(['mark'])
  expect(tagsOf(state, 'x')).toEqual([])
})

it('starts a rule from the glyph and offers each feature once', () => {
  const empty = createEmptyOpenTypeFeaturesState()
  expect(listTagsForGlyph(empty, 'a')).toContain('ss01')
  const added = addGlyphToFeature(empty, 'salt', 'a')!
  expect(tagsOf(added.state, 'a')).toEqual(['salt'])
  expect(listTagsForGlyph(added.state, 'a')).not.toContain('salt')
  expect(listTagsForGlyph(added.state, 'b')).toContain('salt')
  // Until a replacement is chosen the font has to keep compiling.
  expect(generateFea(added.state).text).not.toContain('sub a')
})

it('sets one pair apart without touching the class', () => {
  const state = importFea(`
    @LEFT = [T F];
    @ROUND = [o e];
    feature kern { pos @LEFT @ROUND -40; } kern;
  `)
  const [{ rows }] = listGlyphFeatures(state, 'e')
  const added = addPairException(
    state,
    null,
    rows[0],
    rows[0].rule as PairPositioningRule,
    'e'
  )
  const { text } = generateFea(added.state)
  expect(text).toContain('pos T e -40;')
  expect(text.indexOf('pos T e')).toBeLessThan(text.indexOf('pos @LEFT'))
  expect(added.state.glyphClasses).toEqual(state.glyphClasses)
})

it('names glyphs left without any use, and removes helper lookups', () => {
  const added = addGlyphToFeature(
    createEmptyOpenTypeFeaturesState(),
    'calt',
    'a'
  )!.state
  const [lookup] = added.lookups
  const rule = {
    ...(lookup.rules[0] as ContextualRule),
    lookahead: [{ kind: 'glyph' as const, glyph: 'b' }],
  }
  const state = setContextInput(
    updateLookupRule(added, lookup.id, rule),
    lookup.id,
    rule,
    0,
    { kind: 'glyph', glyph: 'a' },
    'a.alt'
  )
  expect(tagsOf(state, 'a.alt')).toEqual(['calt'])
  const next = deleteLookupRule(state, lookup.id, rule.id)
  expect(next.lookups).toHaveLength(1)

  const glyph = (id: string, extra = {}) => ({ id, name: id, ...extra })
  const liga = importFea('feature liga { sub f i by f_i; } liga;')
  const [ligature] = liga.lookups
  const afterDelete = deleteLookupRule(liga, ligature.id, ligature.rules[0].id)
  const orphans = (glyphs: ReturnType<typeof glyph>[]) =>
    listOrphanedGlyphs(
      afterDelete,
      { glyphs: Object.fromEntries(glyphs.map((item) => [item.id, item])) },
      ligature.rules[0]
    )
  expect(orphans([glyph('f_i')])).toEqual(['f_i'])
  expect(orphans([glyph('f_i', { unicodes: ['FB01'] })])).toEqual([])
  expect(
    orphans([glyph('f_i'), glyph('x', { componentGlyphIds: ['f_i'] })])
  ).toEqual([])
})

it('keeps an exception the pair already has', () => {
  const state = importFea(`
    @ROUND = [o e];
    feature kern { pos f o -50; pos [f t] @ROUND -80; } kern;
  `)
  const [{ rows }] = listGlyphFeatures(state, 'f')
  const shared = rows.at(-1)!
  const pairOf = (current: OpenTypeFeaturesState, ruleId: string) => {
    const rule = current.lookups[0].rules.find(({ id }) => id === ruleId)
    const { right } = rule as PairPositioningRule
    return right.kind === 'glyph' ? right.glyph : null
  }
  const add = (current: OpenTypeFeaturesState) =>
    addPairException(
      current,
      null,
      { lookup: current.lookups[0] },
      shared.rule as PairPositioningRule,
      'f'
    )
  const first = add(state)
  expect(pairOf(first.state, first.ruleId)).toBe('e')
  const fea = generateFea(first.state).text
  expect(fea.indexOf('pos f o -50')).toBeLessThan(fea.indexOf('pos f e -80'))
  const second = add(first.state)
  expect(pairOf(second.state, second.ruleId)).toBe('')
})

it('does not call a glyph unused when something cannot be searched', () => {
  const state = importFea('feature salt { sub f by f.alt; } salt;')
  const rule = state.lookups[0].rules[0]
  const fontData = makeFontData(['f', 'f.alt'])
  const without = deleteLookupRule(state, state.lookups[0].id, rule.id)
  expect(listOrphanedGlyphs(without, fontData, rule)).toEqual(['f.alt'])
  expect(
    listOrphanedGlyphs(
      { ...without, gdef: { glyphClasses: { base: ['f', 'f.alt'] } } },
      fontData,
      rule
    )
  ).toEqual([])
  const unread = {
    ...state,
    lookups: [{ ...state.lookups[0], editable: false, rules: [] }],
  }
  expect(listOrphanedGlyphs(unread, fontData, rule)).toEqual([])
})

it('keeps the answer an imported lookup has for the new framed glyph', () => {
  const state = importFea(`
    lookup X { sub a by a.alt; sub b by b.alt; } X;
    feature calt { sub f a' lookup X i; } calt;
  `)
  const lookup = state.lookups.find(({ rules }) =>
    rules.some(({ kind }) => kind === 'contextualSubstitution')
  )!
  const next = setContextInput(
    state,
    lookup.id,
    lookup.rules[0] as ContextualRule,
    0,
    { kind: 'glyph', glyph: 'b' },
    'a.alt'
  )
  expect(next.lookups).toHaveLength(state.lookups.length)
  expect(generateFea(next).text).toContain("sub f b' lookup X i;")
})
