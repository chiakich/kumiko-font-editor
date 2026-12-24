import { expect, it } from 'vitest'
import type { FontData } from '@/domain'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures/types'
import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import { setRawFeatureTextSource } from '@/lib/openTypeFeatures/featureSourceSections'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import { makeFont, makeGlyph, vertRule } from './verticalTestFont'

const NAMES = ['one', 'one.vert', 'two', 'two.vert', 'alt', 'alt2']
const find = (
  openTypeFeatures: FontData['openTypeFeatures'],
  glyphId = 'one'
) =>
  findVerticalAlternate(
    makeFont(
      NAMES.map((name) => makeGlyph(name, null)),
      { openTypeFeatures }
    ),
    glyphId
  )
const withText = (text: string) =>
  setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), text)
const read = (text: string) => classifyRawFeatureTextSource(withText(text))
const vert = (body: string, before = '') =>
  read(`${before} feature vert { ${body} } vert;`)

it('goes by the name only until there is a vert feature', () => {
  expect(find(undefined)).toBe('one.vert')
  expect(find(createEmptyOpenTypeFeaturesState())).toBe('one.vert')
  expect(find(read('feature liga { sub one by alt; } liga;'))).toBe('one.vert')
  expect(find(vertRule('one', 'alt'))).toBe('alt')
  expect(find(vertRule('one', 'missing'))).toBeNull()
  // The font would leave this one as it is.
  expect(find(vertRule('one', 'alt'), 'two')).toBeNull()
  expect(find(vertRule('one', 'alt', false))).toBeNull()
})

it('follows one lookup after the other', () => {
  const chained = vert(
    'lookup second; lookup first;',
    `lookup first { sub one by alt; } first;
     lookup second { sub alt by alt2; } second;`
  )
  expect(find(chained)).toBe('alt2')
  expect(find(chained, 'alt')).toBe('alt2')
  // Each lookup takes a glyph once.
  expect(find(vert('sub one by alt; sub alt by alt2;'))).toBe('alt')
})

it('claims no form that depends on the neighbours', () => {
  const contextual = vert("sub two one' by alt; sub two by two.vert;")
  expect(find(contextual)).toBeNull()
  expect(find(vert("ignore sub two one'; sub one' by alt;"))).toBeNull()
  expect(
    find(
      vert(
        "@C = [one]; sub two @C' by alt;",
        'lookup plain { sub one by alt2; } plain;'
      )
    )
  ).toBeNull()
  expect(find(vert('sub one two by alt;'))).toBeNull()
})

it('claims a form only where all languages agree', () => {
  const byLanguage = (forms: Array<string | null>): OpenTypeFeaturesState => {
    const base = vertRule('one', 'alt')!
    return {
      ...base,
      features: [
        {
          ...base.features[0],
          entries: forms.map((form, index) => ({
            id: `e${index}`,
            script: 'hani',
            language: `L${index}`,
            lookupIds: form ? [form] : [],
          })),
        },
      ],
      lookups: ['alt', 'alt2'].map((form) => ({
        ...vertRule('one', form)!.lookups[0],
        id: form,
      })),
    }
  }
  expect(find(byLanguage(['alt', 'alt']))).toBe('alt')
  expect(find(byLanguage(['alt', 'alt2']))).toBeNull()
  expect(find(byLanguage(['alt', null]))).toBeNull()
})

it('claims nothing about lookups that could not be read', () => {
  const state = vertRule('one', 'alt')!
  const unread = { ...state.lookups[0], editable: false, rules: [] }
  expect(find({ ...state, lookups: [unread] })).toBeNull()
  expect(
    find(withText('feature vert useExtension { sub one by alt; } vert;'))
  ).toBeNull()
})
