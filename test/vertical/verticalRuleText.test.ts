import { beforeAll, describe, expect, it } from 'vitest'
import type { FontData } from '@/domain'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import { setRawFeatureTextSource } from '@/lib/openTypeFeatures/featureSourceSections'
import { generateFea } from '@/lib/openTypeFeatures/generateFea'
import {
  findVerticalAlternate,
  isVerticalFormUnknown,
} from '@/lib/openTypeFeatures/verticalAlternates'
import { loadShapingRuntime } from '../openTypeFeatures/helpers/shapingRuntime'
import { makeFont, makeGlyph, vertRule } from './verticalTestFont'

const CHARACTERS: Record<string, string> = {
  one: 'a',
  two: 'b',
  three: 'c',
  'four-han': 'd',
}
const TYPED = Object.keys(CHARACTERS)
const NAMES = [...TYPED, ...TYPED.map((name) => `${name}.vert`), 'alt', 'alt2']
const SIMPLE = 'feature vert { sub one by one.vert; } vert;'
const ONE = { one: 'one.vert' }

// What is told of each typed glyph: a form, "?" where unknown, or nothing.
type Told = Partial<Record<string, string>>

const CASES: Array<[name: string, fea: string, told: Told]> = [
  ['a rule alone', SIMPLE, ONE],
  ['aalt', `feature aalt { feature vert; } aalt; ${SIMPLE}`, ONE],
  [
    'a contextual rule in calt',
    `feature calt { sub two one' by alt; } calt; ${SIMPLE}`,
    ONE,
  ],
  [
    'an ignore rule in calt',
    `feature calt { ignore sub two one'; sub one' two by alt; } calt; ${SIMPLE}`,
    ONE,
  ],
  [
    'a many-to-one class rule elsewhere',
    `feature ss01 { sub [one two] by alt; } ss01; ${SIMPLE}`,
    ONE,
  ],
  [
    'vrt2 beside it',
    `feature vrt2 { sub [one two] by alt; } vrt2; ${SIMPLE}`,
    ONE,
  ],
  [
    'lookups from outside',
    `feature aalt { feature vert; } aalt;
     lookup first { sub one by alt; } first;
     lookup second { sub alt by alt2; sub two by two.vert; } second;
     feature vert { lookup second; lookup first; } vert;`,
    { one: 'alt2', two: 'two.vert' },
  ],
  [
    'a lookup from another feature',
    `feature aalt { feature vert; } aalt;
     feature ss01 { lookup shared { sub one by alt; } shared; } ss01;
     feature vert { lookup shared; sub two by two.vert; } vert;`,
    { one: 'alt', two: 'two.vert' },
  ],
  [
    'classes from the prefix, also nested',
    `@A = [one two]; @AV = [one.vert two.vert];
     @B = [@A four-han]; @BV = [@AV four-han.vert];
     feature aalt { feature vert; } aalt;
     feature vert { sub @B by @BV; } vert;`,
    { one: 'one.vert', two: 'two.vert', 'four-han': 'four-han.vert' },
  ],
  [
    'nested classes that are read as rules',
    `@A = [one two]; @AV = [one.vert two.vert];
     @B = [@A four-han]; @BV = [@AV four-han.vert];
     feature vert { sub @B by @BV; } vert;`,
    { one: 'one.vert', two: 'two.vert', 'four-han': 'four-han.vert' },
  ],
  [
    'many for one in vert',
    'feature vert { sub [one two] by alt; sub three by three.vert; } vert;',
    { one: 'alt', two: 'alt', three: 'three.vert' },
  ],
  [
    'a contextual rule in vert',
    `feature vert { sub two one' by alt; sub three by three.vert; } vert;`,
    { one: '?', three: 'three.vert' },
  ],
  [
    'a contextual rule after a plain one',
    `feature vert { sub one by alt; sub two alt' by alt2;
     sub three by three.vert; } vert;`,
    { one: '?', three: 'three.vert' },
  ],
  [
    'an ignore rule in a lookup of vert',
    `lookup some { ignore sub two one'; sub [one three]' by alt; } some;
     feature vert { lookup some; sub two by two.vert; } vert;`,
    { one: '?', three: '?', two: 'two.vert' },
  ],
  [
    'plain rules around a contextual one',
    `feature vert { sub one by alt; sub two three' by three.vert;
     sub alt by alt2; } vert;`,
    { one: 'alt2', three: '?' },
  ],
  [
    'one-to-many beside one-to-one',
    `feature aalt { feature vert; } aalt;
     feature vert { sub one by alt; sub two by three three;
     sub alt by alt2; } vert;`,
    { one: '?', two: '?' },
  ],
  [
    'lookup flags',
    `feature aalt { feature vert; } aalt;
     feature vert { lookupflag IgnoreMarks; sub one by alt;
     lookupflag 0; sub two by two.vert; } vert;`,
    { one: '?', two: 'two.vert' },
  ],
  [
    'languages that agree and that differ',
    `languagesystem DFLT dflt; languagesystem latn dflt;
     feature aalt { feature vert; } aalt;
     feature vert { sub one by one.vert;
     script latn; sub two by two.vert; } vert;`,
    { one: 'one.vert', two: '?' },
  ],
  [
    'comments and a second block',
    `feature aalt { feature vert; } aalt;
     feature vert {
       # sub one by alt2;
       sub one by one.vert;
     } vert;
     feature vert { sub two by two.vert; } vert;`,
    { one: 'one.vert', two: 'two.vert' },
  ],
]

const makeState = (fea: string) =>
  classifyRawFeatureTextSource(
    setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), fea)
  )
const GLYPHS = NAMES.map((name) => makeGlyph(name, null))
const tell = (openTypeFeatures: FontData['openTypeFeatures']) => {
  const font = makeFont(GLYPHS, { openTypeFeatures })
  return Object.fromEntries(
    TYPED.flatMap((name) => {
      const form = isVerticalFormUnknown(font, name)
        ? '?'
        : findVerticalAlternate(font, name)
      return form ? [[name, form]] : []
    })
  )
}

describe('the vertical forms that a feature text gives', () => {
  let shape: Awaited<ReturnType<typeof loadShapingRuntime>>
  beforeAll(async () => {
    shape = await loadShapingRuntime(
      NAMES,
      Object.fromEntries(
        TYPED.map((name) => [name, CHARACTERS[name].codePointAt(0)!])
      )
    )
  }, 120_000)

  it.each(CASES)(
    'are those of HarfBuzz: %s',
    async (_, fea, told) => {
      const state = makeState(fea)
      expect(tell(state)).toEqual(told)
      // Every pair, as rules can look at the neighbours.
      const names = TYPED.flatMap((left) =>
        TYPED.flatMap((right) => [left, right, null])
      )
      const glyphs = await shape(
        generateFea(state).text,
        names.map((name) => (name ? CHARACTERS[name] : ' ')).join(''),
        { direction: 'ttb' }
      )
      for (const [cluster, name] of names.entries()) {
        if (!name || told[name] === '?') continue
        const set = glyphs.filter((glyph) => glyph.cluster === cluster)
        expect(set.map((glyph) => glyph.name)).toEqual([told[name] ?? name])
      }
    },
    120_000
  )
})

it('are read from a Glyphs file', async () => {
  const layers = '( { layerId = "m-1"; width = 1000; } )'
  const { fontData } = await importGlyphsFile(
    new File(
      [
        `{ .formatVersion = 3; familyName = T; unitsPerEm = 1000;
classes = ( { name = Hor; code = "one two"; }, { name = Ver; code = "one.vert two.vert"; } );
featurePrefixes = ( { name = Shared; code = "lookup shared { sub @Hor by @Ver; } shared;"; } );
features = (
{ tag = aalt; code = "feature vert;"; },
{ tag = calt; code = "ignore sub two one'; sub one' two by alt;"; },
{ tag = vert; code = "lookup shared; sub three four-han' by four-han.vert;"; } );
fontMaster = ( { id = "m-1"; name = R; } );
glyphs = ( ${NAMES.map((name) => `{ glyphname = "${name}"; layers = ${layers}; }`).join(', ')} ); }`,
      ],
      'T.glyphs'
    )
  )
  expect(tell(fontData.openTypeFeatures)).toEqual({
    one: 'one.vert',
    two: 'two.vert',
    'four-han': '?',
  })
})

it('stay unknown where a class or a name cannot be told', () => {
  const others = 'feature aalt { feature vert; } aalt;'
  const inVert = (body: string) =>
    tell(makeState(`${others} feature vert { ${body} } vert;`))
  const all = Object.fromEntries(TYPED.map((name) => [name, '?']))
  expect(inVert('sub @Missing by alt;')).toEqual(all)
  expect(inVert('sub [a - z] by alt;')).toEqual(all)
  expect(inVert('sub [a.x-z.x] by alt;')).toEqual(all)
  expect(inVert('lookup missing;')).toEqual(all)
  expect(
    tell(
      makeState(`${others} feature vert useExtension { sub one by alt; } vert;`)
    )
  ).toEqual(all)
  // A name that means two things.
  expect(
    inVert('@X = [one]; sub @X by alt; @X = [two]; sub @X by alt2;')
  ).toEqual(all)
})

it('are plain where the feature is off', () => {
  const state = makeState(`feature aalt { feature vert; } aalt; ${SIMPLE}`)
  expect(tell(state)).toEqual(ONE)
  expect(
    tell({
      ...state,
      rawFeatureSnippets: state.rawFeatureSnippets!.map((snippet) => ({
        ...snippet,
        disabled: snippet.tag === 'vert',
      })),
    })
  ).toEqual({})
})

it('join rules that were added beside the text', () => {
  const added = (from: string, to: string) => {
    const { features, lookups } = vertRule(from, to)!
    return tell({
      ...makeState(`feature aalt { feature vert; } aalt; ${SIMPLE}`),
      features,
      lookups,
    })
  }
  expect(added('two', 'two.vert')).toEqual({ ...ONE, two: 'two.vert' })
  expect(added('one', 'alt')).toEqual({ one: '?' })
  expect(added('one.vert', 'alt')).toEqual({ one: '?' })
})
