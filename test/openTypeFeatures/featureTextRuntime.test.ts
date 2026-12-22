import { beforeAll, expect, it } from 'vitest'
import {
  appendRawFeatureText,
  listConflictingFeatures,
  classifyRawFeatureTextSource,
  createEmptyOpenTypeFeaturesState,
  setRawFeatureTextSource,
  generateFea,
  getRawFeatureText,
  selectUfoFeatureText,
  type LigatureSubstitutionRule,
  type OpenTypeFeaturesState,
  type SingleSubstitutionRule,
} from '@/lib/openTypeFeatures'
import { isRawFeatureTextClassified } from '@/lib/openTypeFeatures/rawFeatureSnippets'
import { upgradeRawFeatureRules } from '@/lib/openTypeFeatures/upgradeRawFeatureRules'
import {
  isFeatureTagEnabled,
  setFeatureTagEnabled,
} from '@/features/common/openTypeFeatures/utils/featureEnablement'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import { makeProjectFontDataFromMetadata } from '@/lib/github/sync/ufoExportSources'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import { loadShapingRuntime } from './helpers/shapingRuntime'
import { importFea } from './openTypeFeatureTestHelpers'

const LETTERS = ['a', 'b', 'c', 'f', 'i', 'l', 'x']
const NAMES = [...LETTERS, 'f_i', 'f_l', 'a.alt', 'b.alt', 'i.TRK', 'i.ROM']

let run: Awaited<ReturnType<typeof loadShapingRuntime>>
beforeAll(async () => {
  run = await loadShapingRuntime(
    NAMES,
    Object.fromEntries(LETTERS.map((name) => [name, name.charCodeAt(0)]))
  )
}, 180000)

const shapeEverywhere = async (fea: string) => {
  const lines: string[] = []
  for (const language of [undefined, 'tr', 'ro']) {
    const glyphs = await run(fea, 'fiflabcxafafxbiab', {
      language,
      features: ['+salt'],
    })
    lines.push(glyphs.map((g) => `${g.name}:${g.xAdvance}`).join(' '))
  }
  return lines
}

const SYSTEMS =
  'languagesystem DFLT dflt; languagesystem latn dflt; languagesystem latn TRK;'

const TEXTS = {
  'one feature in two blocks': `${SYSTEMS}
    feature liga { sub f i by f_i; } liga;
    feature liga { sub f l by f_l; } liga;`,
  'several languages in one block': `${SYSTEMS}
    lookup A { sub a by a.alt; } A;
    feature salt {
      lookup A;
      script latn;
      language TRK; sub i by i.TRK;
      language ROM exclude_dflt; sub i by i.ROM;
    } salt;`,
  'languages listed one by one': `${SYSTEMS}
    lookup A { sub f i by f_i; } A;
    feature liga {
      script DFLT; language dflt; lookup A;
      script latn; language dflt; lookup A;
      language TRK exclude_dflt;
    } liga;
    feature locl { script latn; language TRK; sub i by i.TRK; } locl;`,
  'different kinds of rules side by side': `${SYSTEMS}
    feature liga { sub f i by f_i; sub a by a.alt; sub f l by f_l; } liga;
    feature kern { pos x a.alt -50; pos b <0 0 -20 0>; } kern;`,
  'a script nobody declared': `
    feature liga { sub f i by f_i; } liga;
    feature salt { sub a by a.alt; script latn; sub b by b.alt; } salt;`,
  'lookups shared between features': `${SYSTEMS}
    feature liga { lookup B { sub b by b.alt; } B; sub f i by f_i; } liga;
    feature calt { sub a b' lookup B; sub x f' lookup B b; } calt;
    feature salt { lookup B; } salt;`,
  'flags that last until the next script': `${SYSTEMS}
    feature liga {
      lookupflag IgnoreMarks; sub f i by f_i;
      lookup M { sub f l by f_l; } M;
      script latn; sub a by a.alt;
    } liga;`,
  'a language that only leaves out rules of its own block': `${SYSTEMS}
    feature liga { sub f i by f_i; } liga;
    feature liga { script latn; language TRK exclude_dflt; sub f l by f_l; } liga;
    feature liga { script latn; language ROM; sub i by i.ROM; } liga;`,
  'a language nobody declared, on DFLT': `
    languagesystem latn dflt;
    feature salt { sub b by b.alt; script DFLT; language TRK; sub a by a.alt; } salt;`,
  'a lookup written after a feature': `${SYSTEMS}
    feature liga { sub f by a; } liga;
    lookup X { sub a by b; } X;
    feature calt { lookup X; } calt;`,
  'lookup names that differ in punctuation': `${SYSTEMS}
    lookup A_b { sub a by a.alt; } A_b;
    lookup A.b { sub b by b.alt; } A.b;
    feature salt { lookup A_b; lookup A.b; } salt;`,
  'subtables of class kerning': `${SYSTEMS}
    feature kern {
      pos [a b] [c] -30; subtable; pos [a x] [f b] -80;
    } kern;`,
}

// Written as rules, these would not do what the text says.
const KEPT_AS_CODE = {
  'a class that means something else in each feature': `
    feature liga { @X = [a b]; sub @X by [a.alt b.alt]; } liga;
    feature salt { @X = [c x]; sub @X by [a.alt b.alt]; } salt;`,
  'one-to-one and one-to-many rules in one block':
    'feature ccmp { sub a by b; sub b by c c; } ccmp;',
}

it.each(Object.entries(KEPT_AS_CODE))('keeps %s as code', async (_, text) => {
  const state = importFea(text)
  expect(isRawFeatureTextClassified(state)).toBe(false)
  expect(await shapeEverywhere(generateFea(state).text)).toEqual(
    await shapeEverywhere(text)
  )
})

it.each(Object.entries(TEXTS))('reads %s', async (_, text) => {
  const state = importFea(text)
  expect(isRawFeatureTextClassified(state)).toBe(true)
  const generated = generateFea(state).text
  const expected = await shapeEverywhere(text)
  expect(await shapeEverywhere(generated)).toEqual(expected)
  expect(await shapeEverywhere(generateFea(importFea(generated)).text)).toEqual(
    expected
  )
})

const KERN = `${SYSTEMS} feature kern { pos x a -50; } kern;`
const kernOf = async (state: OpenTypeFeaturesState) =>
  (await run(generateFea(state).text, 'xa'))[0].xAdvance

it('adds a feature file without repeating or losing rules', async () => {
  const state = importFea(KERN)
  expect(await kernOf(state)).toBe(550)

  expect(appendRawFeatureText(state, KERN)).toBe(state)

  const unreadable =
    'feature salt { sub a by a.alt; language DEU required; } salt;'
  const mixed = appendRawFeatureText(state, unreadable)
  expect(mixed.lookups).toHaveLength(1)
  expect(getRawFeatureText(mixed)).toBe(unreadable)
  expect(await kernOf(mixed)).toBe(550)
  expect(await kernOf(appendRawFeatureText(mixed, KERN))).toBe(550)
})

it('keeps edited rules when a feature file is added', async () => {
  const state = importFea('feature salt { sub a by a.alt; } salt;')
  const [lookup] = state.lookups
  const edited = updateLookupRule(state, lookup.id, {
    ...(lookup.rules[0] as SingleSubstitutionRule),
    target: { kind: 'glyph', glyph: 'c' },
  })
  const next = appendRawFeatureText(
    edited,
    'feature salt { sub b by b.alt; } salt;',
    'both'
  )
  const shaped = await run(generateFea(next).text, 'abc', {
    features: ['+salt'],
  })
  expect(shaped.map(({ name }) => name)).toEqual(['a', 'b.alt', 'a.alt'])
})

it('reads numbers in vertical features as vertical', async () => {
  const text = `${SYSTEMS}
    lookup OUT { pos c -7; } OUT;
    feature vkrn {
      pos a x -80; pos b -30 x -20; enum pos [f i] -40 l <1 2 3 4>;
      lookup IN { pos c <0 0 -9 0>; } IN;
      lookup OUT;
    } vkrn;`
  const shape = (fea: string) =>
    run(fea, 'axbxflilc', { features: ['+vkrn'], direction: 'ttb' })
  const state = importFea(text)
  expect(isRawFeatureTextClassified(state)).toBe(true)
  expect(await shape(generateFea(state).text)).toEqual(await shape(text))
})

it.each([
  `# Mine.\n${SYSTEMS} feature vkrn { pos a x -80; } vkrn;`,
  '# Mine.\nfeature kern {\n  # both\n  pos a   -80 x -20;\n} kern;',
])('keeps the file of a project saved by version 2: %#', (text) => {
  const read = classifyRawFeatureTextSource(
    setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), text),
    { asVersion: 2 }
  )
  const upgraded = upgradeRawFeatureRules({
    ...read,
    sourceSections: read.sourceSections.map((section) => ({
      ...section,
      meta: { ...section.meta, classifierVersion: 2 },
    })),
  })
  expect(generateFea(upgraded).text).toBe(generateFea(importFea(text)).text)
  expect(selectUfoFeatureText({ glyphs: {}, openTypeFeatures: upgraded })).toBe(
    text
  )
})

it('keeps a feature off that is only left in a snippet', () => {
  const read = importFea(`${SYSTEMS} feature kern { pos a x -80; } kern;`)
  const off = classifyRawFeatureTextSource(
    setFeatureTagEnabled(read, 'kern', false)
  )
  expect(off.features).toEqual([])
  const upgraded = upgradeRawFeatureRules({
    ...off,
    sourceSections: off.sourceSections.map((section) => ({
      ...section,
      meta: { ...section.meta, classifierVersion: 2 },
    })),
  })
  expect(isFeatureTagEnabled(upgraded, 'kern')).toBe(false)
  expect(generateFea(upgraded).text).not.toContain('pos a x')
})

it('gives saved projects the rules an earlier version left out', () => {
  const full = importFea(TEXTS['languages listed one by one'])
  const [section] = full.sourceSections
  const saved: OpenTypeFeaturesState = {
    ...full,
    features: full.features.map((feature) => ({
      ...feature,
      entries: feature.entries.slice(0, 1),
    })),
    sourceSections: [
      { ...section, meta: { ...section.meta, classifierVersion: undefined } },
    ],
  }
  expect(generateFea(upgradeRawFeatureRules(saved)).text).toBe(
    generateFea(full).text
  )

  const edited = {
    ...saved,
    lookups: saved.lookups.map((lookup) => ({ ...lookup, rules: [] })),
  }
  expect(upgradeRawFeatureRules(edited).features).toEqual(edited.features)
})

const CLASSES = `
  @LC = [a b]; @SC = [a.alt b.alt];
  lookup Q { sub @LC by @SC; } Q;
  feature liga { sub f i by f_i; } liga;`

it.each([
  ['classes', "feature salt { sub x @LC' by @SC; } salt;"],
  [
    'classes it brings along',
    '@LC = [a b]; feature salt { sub @LC by @SC; } salt;',
  ],
  ['lookups', 'feature salt { lookup Q; } salt;'],
  [
    'lookups, from code',
    'feature salt { lookup Q; language DEU required; } salt;',
  ],
])('adds a feature that uses %s of the project', async (_, added) => {
  const state = importFea(CLASSES)
  const [, liga] = state.lookups
  const edited = updateLookupRule(state, liga.id, {
    ...(liga.rules[0] as LigatureSubstitutionRule),
    components: ['f', 'l'],
  })
  const names = async (project: OpenTypeFeaturesState) =>
    (
      await run(generateFea(project).text, 'xaflfi', { features: ['+salt'] })
    ).map(({ name }) => name)
  expect(await names(appendRawFeatureText(state, added))).toEqual([
    'x',
    'a.alt',
    'f',
    'l',
    'f_i',
  ])
  expect(await names(appendRawFeatureText(edited, added))).toEqual([
    'x',
    'a.alt',
    'f_i',
    'f',
    'i',
  ])
})

it('writes the source file back from a project saved before', () => {
  const text =
    'languagesystem DFLT dflt; languagesystem latn dflt; feature liga { sub f i by f_i; } liga;'
  const full = importFea(text)
  const [section] = full.sourceSections
  const openTypeFeatures: OpenTypeFeaturesState = {
    ...full,
    features: full.features.map((feature) => ({
      ...feature,
      entries: feature.entries.slice(0, 1),
    })),
    sourceSections: [
      { ...section, meta: { ...section.meta, classifierVersion: undefined } },
    ],
  }
  const project = { openTypeFeatures } as KumikoProjectRecord
  expect(
    selectUfoFeatureText(makeProjectFontDataFromMetadata(project, []))
  ).toBe(text)
})

it.each(Object.entries(KEPT_AS_CODE))(
  'turns %s back into code in saved projects',
  (_, text) => {
    const read = classifyRawFeatureTextSource(
      setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), text),
      { asVersion: 2 }
    )
    expect(isRawFeatureTextClassified(read)).toBe(true)
    const [section] = read.sourceSections
    const upgraded = upgradeRawFeatureRules({
      ...read,
      sourceSections: [
        { ...section, meta: { ...section.meta, classifierVersion: undefined } },
      ],
    })
    expect(upgraded.lookups).toEqual([])
    expect(generateFea(upgraded).text).toBe(generateFea(importFea(text)).text)
  }
)

const withoutVersion = (state: OpenTypeFeaturesState) => ({
  ...state,
  sourceSections: state.sourceSections.map((section) => ({
    ...section,
    meta: { ...section.meta, classifierVersion: undefined },
  })),
})

it('writes the source file back from a project saved as code', () => {
  const text = `# mine\n${SYSTEMS}\nfeature liga { sub f i by f_i; } liga;`
  const read = importFea(text)
  const saved = withoutVersion({
    ...createEmptyOpenTypeFeaturesState(),
    rawFeatureSnippets: read.rawFeatureSnippets,
    sourceSections: read.sourceSections.map((section) => ({
      ...section,
      stage: 'source' as const,
      status: 'raw' as const,
      recordRefs: [],
      meta: { ...section.meta, classifiedIntoModel: false },
    })),
  })
  const upgraded = upgradeRawFeatureRules(saved)
  expect(upgraded.lookups).toHaveLength(1)
  expect(selectUfoFeatureText({ glyphs: {}, openTypeFeatures: upgraded })).toBe(
    text
  )
})

it('keeps rules made by hand that use what the text defines', () => {
  const read = classifyRawFeatureTextSource(
    setRawFeatureTextSource(
      createEmptyOpenTypeFeaturesState(),
      `lookup Q { sub f i by f_i; } Q;
      feature ccmp { sub a by b; sub b by c c; } ccmp;`
    ),
    { asVersion: 2 }
  )
  const byHand = withoutVersion({
    ...read,
    features: [
      ...read.features,
      {
        ...read.features[0],
        id: 'mine',
        tag: 'rlig',
        entries: [
          {
            ...read.features[0].entries[0],
            id: 'mine_entry',
            lookupIds: ['lookup_raw_Q'],
          },
        ],
      },
    ],
  })
  expect(upgradeRawFeatureRules(byHand).lookups).toEqual(read.lookups)
})

it('adds text without changing what the project has', async () => {
  const kern = importFea('@LC = [a b]; feature kern { pos @LC x -100; } kern;')
  const code = "feature salt { sub @LC' x by c; language DEU required; } salt;"
  const added = appendRawFeatureText(kern, `@LC = [c];\n${code}`)
  expect((await run(generateFea(added).text, 'ax'))[0].xAdvance).toBe(500)

  const calt = importFea(
    "feature calt { lookup foo { sub a by b; } foo; sub x a' lookup foo; } calt;"
  )
  const deleted = { ...calt, features: [], rawFeatureSnippets: undefined }
  const again = appendRawFeatureText(
    deleted,
    "feature calt { lookup foo { sub a by c; } foo; sub x a' lookup foo; language DEU required; } calt;"
  )
  await run(generateFea(again).text, 'xa')
})

it('recognises an imported file that was laid out differently', async () => {
  const imported = classifyRawFeatureTextSource(
    setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), KERN, {
      origin: 'ufo-import',
    })
  )
  expect(imported.lookups[0].origin).toBe('imported')
  const next = appendRawFeatureText(imported, KERN.replaceAll(';', ';\n'))
  expect(await kernOf(next)).toBe(550)
})

const shapeKerning = async (state: OpenTypeFeaturesState) => {
  const { text } = generateFea(state)
  const lines: string[] = []
  for (const language of [undefined, 'tr']) {
    const glyphs = await run(text, 'xaxbcacbfafbfi', { language })
    lines.push(glyphs.map((g) => `${g.name}:${g.xAdvance}`).join(' '))
  }
  return lines
}

const readKern = (rules: string) =>
  importFea(`${SYSTEMS} feature kern { ${rules} } kern;`)
const addKern = (
  state: OpenTypeFeaturesState,
  rules: string,
  choice?: 'file' | 'project' | 'both'
) =>
  appendRawFeatureText(
    state,
    `${SYSTEMS} feature kern { ${rules} } kern; feature liga { sub f i by f_i; } liga;`,
    choice
  )
const CLASS_KERN = 'pos [x c] [a b] -50;'

it.each([
  ['one more pair', `${CLASS_KERN} pos f a -9;`],
  ['another value', 'pos [x c] [a b] -70;'],
  ['a bigger class', 'pos [x c f] [a b] -50;'],
  ['an exception', 'pos x a -10;'],
])('asks which kerning to keep when a file has %s', async (_, rules) => {
  const state = readKern(CLASS_KERN)
  const edited = {
    ...readKern(CLASS_KERN),
    rawFeatureSnippets: undefined,
    sourceSections: [],
  }
  for (const project of [state, edited]) {
    const text = `${SYSTEMS} feature kern { ${rules} } kern;`
    expect(listConflictingFeatures(project, text)).toEqual(['kern'])
    const kept = await shapeKerning(addKern(project, rules))
    const replaced = await shapeKerning(addKern(project, rules, 'file'))
    const liga = 'feature liga { sub f i by f_i; } liga;'
    expect(kept).toEqual(
      await shapeKerning(
        importFea(`${SYSTEMS} feature kern { ${CLASS_KERN} } kern; ${liga}`)
      )
    )
    expect(replaced).toEqual(
      await shapeKerning(
        importFea(`${SYSTEMS} feature kern { ${rules} } kern; ${liga}`)
      )
    )
  }
})

it('takes each newer version of a file', async () => {
  let state = readKern('pos x a -50;')
  for (const value of [-70, -90, -20]) {
    state = addKern(state, `pos x a ${value};`, 'file')
    expect(await kernOf(state)).toBe(600 + value)
  }
  expect(state.lookups).toHaveLength(2)
})

it('adds other pairs beside the ones of the project', async () => {
  const state = readKern(CLASS_KERN)
  const listFor = (rules: string) =>
    listConflictingFeatures(state, `${SYSTEMS} feature kern { ${rules} } kern;`)
  expect(listFor(`# v2\n${CLASS_KERN}`)).toEqual([])
  expect(listFor('pos f a -9;')).toEqual(['kern'])
  const wanted = await shapeKerning(
    importFea(
      `${SYSTEMS} feature kern { ${CLASS_KERN} pos f a -9; } kern; feature liga { sub f i by f_i; } liga;`
    )
  )
  const next = addKern(
    addKern(state, `# v2\n${CLASS_KERN}`),
    'pos f a -9;',
    'both'
  )
  expect(await shapeKerning(next)).toEqual(wanted)
})

it('keeps a new language when the kerning is the same', async () => {
  const systems = 'languagesystem DFLT dflt; languagesystem latn dflt;'
  const kern = 'feature kern { pos x a -50; } kern;'
  const next = appendRawFeatureText(
    importFea(`${systems} ${kern}`),
    `${SYSTEMS} feature kern { pos x a -50 ; } kern;
     table GDEF { GlyphClassDef [a b x], , , ; } GDEF;`
  )
  expect(await shapeKerning(next)).toEqual(
    await shapeKerning(importFea(`${SYSTEMS} ${kern}`))
  )
})

const KERN_BLOCK = 'feature kern { pos @U a -50; } kern;'
it.each([
  ['a class', '@U = [x];', '@U = [x c];', KERN_BLOCK],
  [
    'a class inside a class',
    '@I = [x]; @U = [@I];',
    '@I = [x c]; @U = [@I];',
    KERN_BLOCK,
  ],
  [
    'a class inside a class of a rule',
    '@I = [x];',
    '@I = [x c];',
    'feature kern { pos [@I f] a -50; } kern;',
  ],
  [
    'a lookup called for its context',
    'lookup K { pos x -40; } K;',
    'lookup K { pos x -45; } K;',
    "feature kern { pos x' lookup K a; } kern;",
  ],
  [
    'a lookup',
    'lookup K { pos x a -50; } K;',
    'lookup K { pos x a -80; } K;',
    'feature kern { lookup K; } kern;',
  ],
])(
  'notices a newer file that only changes %s',
  async (_, before, after, kern) => {
    const old = `${SYSTEMS} ${before} ${kern}`
    const text = `${SYSTEMS} ${after} ${kern}`
    const state = importFea(old)
    const edited = {
      ...state,
      lookups: [
        ...state.lookups,
        ...importFea('feature liga { sub f i by f_i; } liga;').lookups,
      ],
    }
    for (const project of [state, edited]) {
      expect(listConflictingFeatures(project, text)).toEqual(['kern'])
      expect(await shapeKerning(appendRawFeatureText(project, text))).toEqual(
        await shapeKerning(importFea(old))
      )
      expect(
        await shapeKerning(appendRawFeatureText(project, text, 'file'))
      ).toEqual(await shapeKerning(importFea(text)))
    }
  }
)

it.each([
  ['a class that grew', '@F = [a]; @T = [x];', '@F = [a b]; @T = [x c];'],
  ['another result', '@F = [a]; @T = [x];', '@F = [a]; @T = [c];'],
])('asks about substitutions with %s', async (_, before, after) => {
  const sub = (classes: string) =>
    `${classes} feature ss01 { sub @F by @T; } ss01;`
  const state = importFea(sub(before))
  expect(listConflictingFeatures(state, sub(after))).toEqual(['ss01'])
  const shape = async (item: OpenTypeFeaturesState) =>
    (await run(generateFea(item).text, 'ab', { features: ['ss01'] })).map(
      ({ name }) => name
    )
  const added = (choice: 'file' | 'project') =>
    shape(appendRawFeatureText(state, sub(after), choice))
  expect(await added('file')).toEqual(await shape(importFea(sub(after))))
  expect(await added('project')).toEqual(await shape(state))
})

it('stays readable when the kept feature defined a lookup for others', async () => {
  const state = importFea('feature kern { pos x a -50; } kern;')
  const next = appendRawFeatureText(
    state,
    `feature kern { lookup KK { pos x a -60; } KK; } kern;
     feature dist { lookup KK; } dist;`
  )
  expect(await kernOf(next)).toBe(550)
})

const TOP = 'markClass [x] <anchor 100 500> @TOP;'
const BASE = 'pos base [a] <anchor 250 700> mark @TOP;'
const LIGATURE =
  'pos ligature [f_i] <anchor 100 700> mark @TOP ligComponent <anchor 400 700> mark @TOP;'
it.each([
  ['a moved mark anchor', TOP.replace('100', '150'), BASE],
  ['another mark', TOP.replace('[x]', '[x c]'), BASE],
  [
    'moved anchors on both sides',
    TOP.replace('100', '150'),
    BASE.replace('250', '300'),
  ],
  ['a moved mark anchor on a ligature', TOP.replace('100', '150'), LIGATURE],
])('asks which marks to keep when a file has %s', async (_, top, rule) => {
  const fea = (mark: string, rules: string) =>
    `${SYSTEMS} ${mark} feature ccmp { sub f i by f_i; } ccmp; feature mark { ${rules} } mark;`
  const before = importFea(fea(TOP, rule === LIGATURE ? LIGATURE : BASE))
  const file = `${fea(top, rule)} feature kern { pos b b -10; } kern;`
  const place = async (state: OpenTypeFeaturesState) =>
    (await run(generateFea(state).text, 'axfixacbb')).map(
      ({ name, xAdvance, xOffset, yOffset }) =>
        [name, xAdvance, xOffset, yOffset].join(' ')
    )
  const kern = 'feature kern { pos b b -10; } kern;'
  const old = `${fea(TOP, rule === LIGATURE ? LIGATURE : BASE)} ${kern}`
  const edited = {
    ...before,
    rawFeatureSnippets: undefined,
    sourceSections: [],
  }
  for (const project of [before, edited]) {
    expect(listConflictingFeatures(project, file)).toEqual(['mark'])
    const add = (choice: 'file' | 'project' | 'both') =>
      appendRawFeatureText(project, file, choice)
    expect(await place(add('file'))).toEqual(await place(importFea(file)))
    expect(await place(add('project'))).toEqual(await place(importFea(old)))
    expect(add('project').markClasses).toHaveLength(1)
    expect(add('file').markClasses).toHaveLength(1)
    await place(add('both'))
  }
})

it.each([
  ['a class that holds a mark class', `${TOP} @MARKS = [@TOP];`],
  [
    'a mark class that holds a class',
    '@M = [x]; markClass @M <anchor 100 500> @TOP; @MARKS = [@TOP];',
  ],
])('writes %s in an order that compiles', async (_, classes) => {
  const fea = `${SYSTEMS} ${classes} feature mark { ${BASE} } mark; lookup K { pos b -10; } K; feature kern { pos b' lookup K @MARKS; } kern;`
  const state = importFea(fea)
  expect(isRawFeatureTextClassified(state)).toBe(true)
  const place = async (text: string) =>
    (await run(text, 'axbxb')).map(({ xAdvance, xOffset }) => [
      xAdvance,
      xOffset,
    ])
  const written = generateFea({
    ...state,
    rawFeatureSnippets: undefined,
    sourceSections: [],
  }).text
  expect(await place(written)).toEqual(await place(fea))

  const file = fea.replace('100 500', '150 500').replace('[@TOP]', '[@TOP c]')
  expect(listConflictingFeatures(state, file)).toEqual(['mark', 'kern'])
  expect(
    await place(generateFea(appendRawFeatureText(state, file, 'file')).text)
  ).toEqual(await place(file))
})

const withRepeat = (
  first: string,
  second: string,
  origin: 'imported' | 'manual' = 'imported'
) => {
  const read = (rule: string) => importFea(`feature salt { ${rule} } salt;`)
  const state = read(first)
  const [lookup] = state.lookups
  const [{ rules }] = read(second).lookups
  return {
    ...state,
    lookups: [
      {
        ...lookup,
        rules: [
          ...lookup.rules,
          ...rules.map((rule) => ({
            ...rule,
            id: `${rule.id}-2`,
            meta: {
              ...rule.meta,
              origin,
              provenance: { table: lookup.table, subtableIndex: 1 },
            },
          })),
        ],
      },
    ],
  }
}

const shapeAlternates = async (state: OpenTypeFeaturesState) =>
  (await run(generateFea(state).text, 'afi', { features: ['+salt'] })).map(
    ({ name, xAdvance }) => `${name}:${xAdvance}`
  )

it.each([
  ['single', 'sub a by a.alt;', 'sub a by b.alt;'],
  ['multiple', 'sub a by a.alt b;', 'sub a by b.alt b;'],
  ['alternate', 'sub a from [a.alt b];', 'sub a from [b.alt b];'],
  ['ligature', 'sub f i by f_i;', 'sub f i by f_l;'],
  ['positioning', 'pos a <0 0 50 0>;', 'pos a <0 0 90 0>;'],
])(
  'leaves out a %s rule that a font repeats in a later subtable',
  async (_, first, second) => {
    expect(await shapeAlternates(withRepeat(first, second))).toEqual(
      await shapeAlternates(importFea(`feature salt { ${first} } salt;`))
    )
    // A rule the user adds is not dropped without a word.
    expect(generateFea(withRepeat(first, second, 'manual')).text).not.toBe(
      generateFea(withRepeat(first, second)).text
    )
  }
)

it('writes the later rule when the first one is unfinished', async () => {
  const state = withRepeat('sub a by a.alt;', 'sub a by b.alt;')
  const [lookup] = state.lookups
  const [first, ...rest] = lookup.rules
  const unfinished = { ...first, replacement: '' } as SingleSubstitutionRule
  const shaped = await shapeAlternates({
    ...state,
    lookups: [{ ...lookup, rules: [unfinished, ...rest] }],
  })
  expect(shaped[0]).toMatch(/^b\.alt:/)
})

it.each([
  'sub a by a.alt; sub a by a.alt;',
  'sub f i by f_i; sub f i by f_l;',
  'sub f i by f_i; subtable; sub f i by f_l;',
])('keeps the text of a features.fea with a repeated rule: %s', (rules) => {
  const text = `# mine\nfeature salt { ${rules} } salt;`
  const options = { origin: 'ufo-import' } as const
  const openTypeFeatures = classifyRawFeatureTextSource(
    setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), text, options),
    options
  )
  expect(selectUfoFeatureText({ glyphs: {}, openTypeFeatures })).toBe(text)
})

it('keeps classes apart whose names or glyphs begin the same', async () => {
  const long = Array.from({ length: 30 }, (_, index) => `cid${20000 + index}`)
  const list = (glyph: string) => `[${[...long, glyph].join(' ')}]`
  const { glyphClasses } = importFea(`
lookup A { sub a by a.alt; } A;
lookup B { sub b by b.alt; } B;
feature salt { sub ${list('a')}' lookup A x; sub ${list('b')}' lookup B x; } salt;`)
  expect(new Set(glyphClasses.map(({ id }) => id)).size).toBe(2)

  const { markClasses } = importFea(`
markClass [a] <anchor 1 1> @M.a;
markClass [b] <anchor 2 2> @M_a;
feature mark { pos base x <anchor 1 1> mark @M.a; pos base c <anchor 1 1> mark @M_a; } mark;`)
  expect(markClasses.map(({ marks }) => marks.length)).toEqual([1, 1])

  const state = importFea(`
@x.a = [a]; @x_a = [b];
lookup A { sub a by a.alt; } A;
lookup B { sub b by b.alt; } B;
feature salt { sub @x.a' lookup A x; sub @x_a' lookup B x; } salt;`)
  const shaped = await run(generateFea(state).text, 'axbx', {
    features: ['+salt'],
  })
  expect(shaped.map(({ name }) => name)).toEqual(['a.alt', 'x', 'b.alt', 'x'])
})

it.each([
  '@x.a = [a]; @x_a = [b]; # mine\nfeature kern { pos @x.a x -80; pos @x_a x -20; } kern;',
  '# mine\nmarkClass [a] <anchor 1 1> @M.a; markClass [b] <anchor 2 2> @M_a; feature mark { pos base x <anchor 1 1> mark @M.a; pos base c <anchor 1 1> mark @M_a; } mark;',
  '@x.a = [a]; @x_a = [b]; # mine\nfeature vkrn { pos @x.a x -80; pos @x_a x -20; } vkrn;',
])('repairs a project of version 3 whose classes shared an id: %#', (text) => {
  const read = classifyRawFeatureTextSource(
    setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), text),
    { asVersion: 3 }
  )
  expect(isRawFeatureTextClassified(read)).toBe(true)
  expect(generateFea(read).text).not.toBe(generateFea(importFea(text)).text)
  const upgraded = upgradeRawFeatureRules({
    ...read,
    sourceSections: read.sourceSections.map((section) => ({
      ...section,
      meta: { ...section.meta, classifierVersion: 3 },
    })),
  })
  expect(generateFea(upgraded).text).toBe(generateFea(importFea(text)).text)
  expect(selectUfoFeatureText({ glyphs: {}, openTypeFeatures: upgraded })).toBe(
    text
  )
})

it('reads thousands of classes that begin the same without delay', () => {
  const start = Array.from({ length: 12 }, (_, index) => `cid1000${index}`)
  const lines = Array.from(
    { length: 5000 },
    (_, index) => `sub [${start.join(' ')} g${index}]' lookup A x;`
  )
  const startedAt = performance.now()
  const { glyphClasses } = importFea(
    `lookup A { sub a by a.alt; } A; feature salt { ${lines.join('\n')} } salt;`
  )
  expect(new Set(glyphClasses.map(({ id }) => id)).size).toBe(5000)
  expect(performance.now() - startedAt).toBeLessThan(3000)
})

it.each([
  ['nothing shares an id', 'feature ss01 { sub a by b; } ss01;'],
  [
    'classes share an id',
    '@x.a = [f]; @x_a = [i]; feature ss01 { sub a by b; } ss01; feature kern { pos @x.a x 5; pos @x_a x 9; } kern;',
  ],
])('keeps the order of lookups of a project when %s', async (_, text) => {
  const read = classifyRawFeatureTextSource(
    setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), text),
    { asVersion: 3 }
  )
  const own = importFea('feature ss02 { sub b by c; } ss02;')
  const [section] = read.sourceSections
  const saved: OpenTypeFeaturesState = {
    ...read,
    lookups: [...read.lookups, { ...own.lookups[0], id: 'own' }],
    features: [
      ...read.features,
      {
        ...own.features[0],
        id: 'own_feature',
        entries: own.features[0].entries.map((entry) => ({
          ...entry,
          lookupIds: ['own'],
        })),
      },
    ],
    sourceSections: [
      { ...section, meta: { ...section.meta, classifierVersion: 3 } },
    ],
  }
  const shaped = await run(
    generateFea(upgradeRawFeatureRules(saved)).text,
    'a',
    { features: ['+ss01', '+ss02'] }
  )
  expect(shaped.map(({ name }) => name)).toEqual(['c'])
})

it('knows inline classes that Kumiko named in the file', () => {
  const { glyphClasses } = importFea(
    '@KumikoRawInline_x_c = [x c]; feature kern { pos a [x c] -80; } kern;'
  )
  expect(glyphClasses).toHaveLength(1)
})
