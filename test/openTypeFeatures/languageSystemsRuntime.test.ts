import { beforeAll, expect, it } from 'vitest'
import {
  applyAutoFeatureSuggestion,
  buildAutoFeatureSuggestions,
  classifyRawFeatureTextSource,
  createEmptyOpenTypeFeaturesState,
  generateFea,
  type ContextualRule,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import {
  addRuleToFeature,
  createFeature,
} from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import {
  getHelperReplacement,
  setContextInput,
} from '@/features/common/openTypeFeatures/utils/contextRuleEdit'
import {
  isFeatureTagEnabled,
  setFeatureTagEnabled,
} from '@/features/common/openTypeFeatures/utils/featureEnablement'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import {
  loadShapingRuntime,
  type ShapingOptions,
} from './helpers/shapingRuntime'
import { importFea, makeFontData } from './openTypeFeatureTestHelpers'

const NAMES = [
  'f',
  'i',
  'a',
  'zero',
  'f_i',
  'a.ss01',
  'a.ss05',
  'zero.tf',
  'zero.tnum',
  'i.loclTRK',
  'i.loclROM',
]
const LIGA = 'feature liga { sub f i by f_i; } liga;'
const HEADER = 'languagesystem DFLT dflt;\nlanguagesystem latn dflt;\n'

const accept = (state: OpenTypeFeaturesState, names: string[]) =>
  buildAutoFeatureSuggestions(makeFontData(names), state)
    .filter((suggestion) => suggestion.featureTag !== 'liga')
    .reduce(applyAutoFeatureSuggestion, state)

const CODE_POINTS = { f: 0x66, i: 0x69, a: 0x61, zero: 0x30 }

let run: Awaited<ReturnType<typeof loadShapingRuntime>>
beforeAll(async () => {
  run = await loadShapingRuntime(NAMES, CODE_POINTS)
}, 180000)

const shapeGlyphs = (
  state: OpenTypeFeaturesState,
  text: string,
  options: ShapingOptions = {},
  extraFea = ''
) => run(generateFea(state).text + extraFea, text, options)

const shape = async (...input: Parameters<typeof shapeGlyphs>) =>
  (await shapeGlyphs(...input)).map((glyph) => glyph.name)

const KERN_LATN =
  'feature kern { script latn; language dflt; pos f a -50; } kern;'

it.each([
  ['a declared language system', HEADER + LIGA],
  ['a script only GPOS has', `${LIGA}\n${KERN_LATN}`],
])('keeps older features working next to a new one: %s', async (_, fea) => {
  const imported = importFea(fea)
  expect(imported.features.length).toBeGreaterThan(0)
  const accepted = accept(imported, ['a', 'a.ss01'])
  expect(await shape(accepted, 'fia', { features: ['+ss01'] })).toEqual([
    'f_i',
    'a.ss01',
  ])

  const created = createFeature(imported, 'ss05')!
  const feature = created.state.features.find(({ tag }) => tag === 'ss05')!
  const added = addRuleToFeature(created.state, feature, 'singleSubstitution')
  const lookup = added.state.lookups.at(-1)!
  const authored = updateLookupRule(added.state, lookup.id, {
    ...lookup.rules[0],
    target: { kind: 'glyph', glyph: 'a' },
    replacement: 'a.ss05',
  } as (typeof lookup.rules)[number])
  expect(await shape(authored, 'fia', { features: ['+ss05'] })).toEqual([
    'f_i',
    'a.ss05',
  ])
})

it('reaches Latin text when the table already has a Latin script', async () => {
  const imported = importFea(
    'feature liga { script latn; language dflt; sub f i by f_i; } liga;'
  )
  const accepted = accept(imported, ['a', 'a.ss01'])
  expect(await shape(accepted, 'fia', { features: ['+ss01'] })).toEqual([
    'f_i',
    'a.ss01',
  ])
})

it.each([
  ['no scripts', LIGA],
  ['a declared language system', HEADER + LIGA],
])('localizes one language and leaves the rest alone: %s', async (_, fea) => {
  const state = accept(importFea(fea), [
    'i',
    'i.loclTRK',
    'i.loclROM',
    'zero',
    'zero.tf',
    'zero.tnum',
  ])
  expect(await shape(state, 'ifi')).toEqual(['i', 'f_i'])
  expect(await shape(state, 'i', { language: 'tr' })).toEqual(['i.loclTRK'])
  expect(await shape(state, 'i', { language: 'ro' })).toEqual(['i.loclROM'])
  // locl runs before liga, so only the untouched f shows liga is reachable.
  expect(
    state.features
      .find(({ tag }) => tag === 'liga')!
      .entries.map(({ language }) => language.trim())
  ).toEqual(['dflt', 'dflt', 'TRK', 'ROM'])
  expect(await shape(state, '0', { features: ['+tnum'] })).toEqual(['zero.tf'])
})

it('applies an authored contextual rule only between its neighbours', async () => {
  const created = createFeature(createEmptyOpenTypeFeaturesState(), 'calt')!
  const added = addRuleToFeature(
    created.state,
    created.state.features[0],
    'contextualSubstitution'
  )
  const { id } = added.state.lookups[0]
  const glyph = (name: string) => ({ kind: 'glyph' as const, glyph: name })
  const ruleOf = (state: OpenTypeFeaturesState) =>
    state.lookups.find((lookup) => lookup.id === id)!.rules[0] as ContextualRule
  const inContext = updateLookupRule(added.state, id, {
    ...ruleOf(added.state),
    backtrack: [glyph('f'), glyph('i')],
  })
  // The replacement can be chosen before the glyph it replaces.
  const replaced = setContextInput(
    inContext,
    id,
    ruleOf(inContext),
    0,
    glyph(''),
    'a.ss01'
  )
  const complete = setContextInput(
    replaced,
    id,
    ruleOf(replaced),
    0,
    glyph('a'),
    getHelperReplacement(replaced, ruleOf(replaced).input[0])
  )
  expect(complete.lookups).toHaveLength(2)
  expect(await shape(complete, 'fiaifa')).toEqual([
    'f',
    'i',
    'a.ss01',
    'i',
    'f',
    'a',
  ])
})

const UNSUPPORTED =
  'feature ss05 { sub a by a.ss05; language DEU required; } ss05;'

it('compiles text that declares its own language systems', async () => {
  const state = importFea(`${HEADER}${LIGA}\n${UNSUPPORTED}`)
  expect(state.features).toEqual([])
  expect(await shape(state, 'fia', { features: ['+ss05'] })).toEqual([
    'f_i',
    'a.ss05',
  ])
})

it('never claims to export text that was off while the rest became rules', async () => {
  const off = setFeatureTagEnabled(
    importFea(`${LIGA}\n${UNSUPPORTED}`),
    'ss05',
    false
  )
  const classified = classifyRawFeatureTextSource(off, {
    origin: 'manual-input',
  })
  expect(classified.features.map(({ tag }) => tag)).toEqual(['liga'])
  const on = setFeatureTagEnabled(classified, 'ss05', true)
  expect(isFeatureTagEnabled(on, 'ss05')).toBe(false)
  expect(await shape(on, 'fia', { features: ['+ss05'] })).toEqual(['f_i', 'a'])
})

it('keeps marks in place when a language is added to a kerned font', async () => {
  const marked = importFea(
    `languagesystem DFLT dflt; languagesystem latn dflt; # one line
     markClass zero <anchor 0 0> @TOP;
     feature mark { pos base a <anchor 200 100> mark @TOP; } mark;`
  )
  const state = accept(marked, ['i', 'i.loclTRK'])
  const kern = '\nfeature kern { pos f i -50; } kern;'
  const offsets = async (candidate: OpenTypeFeaturesState) =>
    (await shapeGlyphs(candidate, 'a0', {}, kern)).map(
      ({ xOffset, yOffset }) => [xOffset, yOffset]
    )
  expect((await offsets(state))[1]).toEqual([-400, 100])
})

it('compiles raw text after a language is added', async () => {
  const raw = importFea(
    `languagesystem DFLT dflt; languagesystem latn dflt;\n${LIGA}\n${UNSUPPORTED}`
  )
  expect(await shape(accept(raw, ['i', 'i.loclTRK']), 'fia')).toEqual([
    'f_i',
    'a',
  ])
})
