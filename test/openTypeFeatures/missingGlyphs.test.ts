import { beforeAll, describe, expect, it } from 'vitest'
import {
  deriveOpenTypeExportWarnings,
  generateFea,
  hasBlockingExportWarnings,
  validateFeatures,
} from '@/lib/openTypeFeatures'
import { withoutMissingGlyphs } from '@/lib/openTypeFeatures/missingGlyphs'
import { loadShapingRuntime } from './helpers/shapingRuntime'
import { importFea, makeFontData } from './openTypeFeatureTestHelpers'

const NAMES = ['a', 'b', 'c', 'f', 'i', 'x', 'f_i', 'a.alt']

let run: Awaited<ReturnType<typeof loadShapingRuntime>>
beforeAll(async () => {
  run = await loadShapingRuntime(
    NAMES,
    Object.fromEntries(
      NAMES.filter((name) => name.length === 1).map((name) => [
        name,
        name.charCodeAt(0),
      ])
    )
  )
}, 180000)

const SYSTEMS = 'languagesystem DFLT dflt; languagesystem latn dflt;'

describe('features that name glyphs the font does not have', () => {
  it.each([
    [
      'a ligature and a class',
      '@A = [a gone]; feature liga { sub f i by f_i; sub f gone by gone_i; } liga; feature kern { pos @A x -50; pos gone x -70; } kern;',
      '@A = [a]; feature liga { sub f i by f_i; } liga; feature kern { pos @A x -50; } kern;',
    ],
    [
      'a class inside others that is empty then',
      '@G = [gone]; @A = [a @G]; feature kern { pos @A x -50; pos @G b -70; pos [@G c] x -30; } kern;',
      '@A = [a]; feature kern { pos @A x -50; pos [c] x -30; } kern;',
    ],
    [
      'alternates, sequences and single rules',
      'feature aalt { sub a from [gone a.alt]; } aalt; feature ccmp { sub b by c gone; } ccmp; feature locl { sub gone by a; sub x by gone; } locl;',
      'feature aalt { sub a from [a.alt]; } aalt;',
    ],
    [
      'a lookup called for its context',
      "lookup K { pos gone -40; } K; lookup L { pos b -20; } L; feature kern { pos a' lookup K b' lookup L; pos gone' lookup L b; } kern;",
      "lookup L { pos b -20; } L; feature kern { pos a' b' lookup L; } kern;",
    ],
    [
      'reverse substitution',
      "feature calt { rsub a' x by a.alt; rsub b' gone by c; } calt;",
      "feature calt { rsub a' x by a.alt; } calt;",
    ],
    [
      'marks',
      '@M = [x gone]; markClass [x gone] <anchor 100 500> @TOP; markClass [gone] <anchor 100 0> @LOW; lookup F { lookupflag UseMarkFilteringSet @M; pos a b -10; } F; feature mark { pos base [a gone] <anchor 250 700> mark @TOP <anchor 250 0> mark @LOW; pos base b <anchor 250 0> mark @LOW; } mark; feature kern { lookup F; } kern;',
      '@M = [x]; markClass x <anchor 100 500> @TOP; lookup F { lookupflag UseMarkFilteringSet @M; pos a b -10; } F; feature mark { pos base a <anchor 250 700> mark @TOP; } mark; feature kern { lookup F; } kern;',
    ],
    [
      'cursive positioning',
      'feature curs { pos cursive a <anchor 0 0> <anchor 500 0>; pos cursive gone <anchor 0 0> <anchor 500 0>; } curs;',
      'feature curs { pos cursive a <anchor 0 0> <anchor 500 0>; } curs;',
    ],
    [
      'ranges',
      '@R = [a-c x]; @S = [w - x]; feature kern { pos @R i -50; pos [e-f b] a -30; pos @S a -20; pos [d - e] a -9; } kern;',
      '@R = [a b c x]; @S = [x]; feature kern { pos @R i -50; pos [f b] a -30; pos @S a -20; } kern;',
    ],
    [
      'a subtable that starts with the rule left out',
      'feature kern { pos gone a -5; subtable; pos [x] [a] -50; subtable; pos [gone] [a] -9; pos [x] [b] -70; } kern;',
      'feature kern { pos [x] [a] -50; subtable; pos [x] [b] -70; } kern;',
    ],
    [
      'a rule for a glyph named NULL',
      'feature ccmp { sub NULL by a; sub b by NULL; } ccmp; feature kern { pos [NULL a] x -9; } kern;',
      'feature ccmp { sub b by NULL; } ccmp; feature kern { pos [a] x -9; } kern;',
    ],
    [
      'classes of GDEF',
      'lookup L { lookupflag IgnoreMarks; pos x a -9; pos x gone -9; } L; feature kern { lookup L; } kern; table GDEF { GlyphClassDef [a x gone], , [b - c], ; } GDEF;',
      'lookup L { lookupflag IgnoreMarks; pos x a -9; } L; feature kern { lookup L; } kern; table GDEF { GlyphClassDef [a x], , [b c], ; } GDEF;',
    ],
  ])('still work without them: %s', async (_, fea, wanted) => {
    const state = importFea(`${SYSTEMS} ${fea}`)
    const diagnostics = validateFeatures(state, makeFontData(NAMES))
    expect(diagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      []
    )
    const warnings = deriveOpenTypeExportWarnings(state, { diagnostics })
    expect(warnings.map(({ code }) => code)).toContain('missing-glyphs')
    expect(hasBlockingExportWarnings(warnings)).toBe(false)

    const text = generateFea(
      withoutMissingGlyphs(state, (id) => NAMES.includes(id))
    ).text
    const shape = async (features: string) =>
      (await run(features, 'fiaxbxabcxbabaxx', { features: ['+aalt=1'] })).map(
        ({ name, xAdvance, xOffset, yOffset }) =>
          [name, xAdvance, xOffset, yOffset].join(' ')
      )
    expect(await shape(text)).toEqual(await shape(`${SYSTEMS} ${wanted}`))
  })

  it('are written the same when nothing is missing', () => {
    const NAMES =
      'a b c f i x f_i h-y cid00009 cid00010 cid00011 cid00012'.split(' ')
    const state = importFea(
      `${SYSTEMS} @A = [a b]; markClass x <anchor 0 0> @T; lookup K { pos b -40; } K; feature kern { pos a' lookup K @A; pos [@A a-c] x -9; } kern; feature mark { pos base a <anchor 1 2> mark @T; } mark; feature ccmp { sub a by NULL; } ccmp; feature liga { sub \\f \\i by \\f_i; } liga; feature cpsp { pos x [\\a \\12 h-y] -10; pos x \\b -7; pos x [\\9-\\12] -5; } cpsp; languagesystem latn TRK;`
    )
    expect(
      generateFea(withoutMissingGlyphs(state, (id) => NAMES.includes(id))).text
    ).toBe(generateFea(state).text)
    expect(
      validateFeatures(state, makeFontData(NAMES)).filter(({ id }) =>
        /missing|left-out|tag-length/.test(id)
      )
    ).toEqual([])
  })

  it.each([
    [
      'pairs that move both glyphs',
      'feature kern { pos a x -80 -20; pos b <1 2 3 0> x <4 5 6 0>; enum pos [c f] i -7 -9; pos [f i] [a] -5 -6; } kern;',
      'feature kern { pos a -80 x -20; pos b <1 2 3 0> x <4 5 6 0>; pos c -7 i -9; pos f -7 i -9; pos [f i] -5 [a] -6; } kern;',
    ],
    [
      'a component without anchors',
      'markClass x <anchor 100 500> @TOP; feature mark { pos ligature f_i <anchor NULL> ligComponent <anchor 9 700> mark @TOP; } mark;',
      'markClass x <anchor 100 500> @TOP; feature mark { pos ligature f_i <anchor NULL> ligComponent <anchor 9 700> mark @TOP; } mark;',
    ],
    [
      'a glyph in two classes of GDEF',
      'lookup L { lookupflag IgnoreMarks; pos x a -9; } L; feature kern { lookup L; } kern; table GDEF { GlyphClassDef [a b x], , [b c], ; } GDEF;',
      'lookup L { lookupflag IgnoreMarks; pos x a -9; } L; feature kern { lookup L; } kern; table GDEF { GlyphClassDef [a x], , [b c], ; } GDEF;',
    ],
  ])('compile: %s', async (_, fea, wanted) => {
    const state = importFea(`${SYSTEMS} ${fea}`)
    expect(
      validateFeatures(state, makeFontData(NAMES)).filter(
        ({ severity }) => severity === 'error'
      )
    ).toEqual([])
    const shape = async (features: string) =>
      (await run(features, 'fixaxbxbacxbcifiaxa')).map(
        ({ name, xAdvance, xOffset, yOffset }) =>
          [name, xAdvance, xOffset, yOffset].join(' ')
      )
    const { text } = generateFea(state)
    expect(text).toContain('pos ')
    expect(await shape(text)).toEqual(await shape(`${SYSTEMS} ${wanted}`))
    const withoutIds = (value: string) => value.replace(/# kumiko-.*/g, '')
    expect(withoutIds(generateFea(importFea(text)).text)).toBe(withoutIds(text))
  })

  it('leave out marks and lookups that are not there', async () => {
    const state = importFea(
      `${SYSTEMS} markClass x <anchor 0 0> @T; lookup K { pos b -40; } K; feature kern { pos a' lookup K b; } kern; feature mark { pos base a <anchor 1 2> mark @T; pos base b <anchor 3 4> mark @T; } mark;`
    )
    const broken = {
      ...state,
      lookups: state.lookups
        .filter(({ name }) => name !== 'K')
        .map((lookup) => ({
          ...lookup,
          rules: lookup.rules.map((rule) =>
            rule.kind === 'markToBase'
              ? { ...rule, anchors: { ...rule.anchors, gone: { x: 0, y: 0 } } }
              : rule
          ),
        })),
    }
    const diagnostics = validateFeatures(broken, makeFontData(NAMES))
    expect(diagnostics.map(({ severity }) => severity)).not.toContain('error')
    const shaped = await run(generateFea(broken).text, 'abax')
    expect(shaped.map(({ xAdvance }) => xAdvance)).toEqual([600, 600, 600, 0])
    expect(shaped[3].xOffset).not.toBe(0)
  })
})
