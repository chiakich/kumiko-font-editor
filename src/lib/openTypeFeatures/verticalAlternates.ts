import type { FontData } from '@/domain'
import { stripComments } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import {
  getRawFeatureText,
  isRawFeatureTextClassified,
} from '@/lib/openTypeFeatures/rawFeatureSnippets'
import {
  readVerticalRules,
  type Substitute,
} from '@/lib/openTypeFeatures/rawVerticalRules'
import type {
  GlyphSelector,
  LookupRecord,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'

const TAG = 'vert'

const substituteByState = new WeakMap<OpenTypeFeaturesState, Substitute>()

const listRuleSelectors = (rule: Rule): GlyphSelector[] => {
  const ofGlyphs = (glyphs: string[]) =>
    glyphs.map((glyph) => ({ kind: 'glyph' as const, glyph }))
  switch (rule.kind) {
    case 'singleSubstitution':
    case 'reverseChainingSingleSubstitution':
      return [rule.target]
    case 'multipleSubstitution':
    case 'alternateSubstitution':
      return ofGlyphs([rule.target])
    case 'ligatureSubstitution':
      return ofGlyphs(rule.components)
    case 'contextualSubstitution':
      return rule.input.map(({ selector }) => selector)
    default:
      return []
  }
}

const readSubstitute = (state: OpenTypeFeaturesState): Substitute => {
  const classes = new Map(state.glyphClasses.map((item) => [item.id, item]))
  const lookups = new Map(state.lookups.map((lookup) => [lookup.id, lookup]))
  const order = new Map(state.lookups.map(({ id }, index) => [id, index]))
  const classesByName = new Map(
    state.glyphClasses.map((item) => [
      item.name.startsWith('@') ? item.name : `@${item.name}`,
      item.glyphs,
    ])
  )
  // Rules and classes can name other classes where a glyph is expected.
  const resolve = (name: string, seen: string[] = []): string[] =>
    name.startsWith('@') && !seen.includes(name)
      ? (classesByName.get(name) ?? []).flatMap((item) =>
          resolve(item, [...seen, name])
        )
      : [name]
  const listGlyphs = (selector: GlyphSelector) =>
    (selector.kind === 'glyph'
      ? [selector.glyph]
      : (classes.get(selector.classId)?.glyphs ?? [])
    ).flatMap((name) => resolve(name))

  const applyLookup = (
    { rules, lookupFlag }: LookupRecord,
    glyphId: string
  ): string | null => {
    const rule = rules.find((item) =>
      listRuleSelectors(item).some((selector) =>
        listGlyphs(selector).includes(glyphId)
      )
    )
    if (!rule) return glyphId
    const isPlain =
      rules.every(({ kind }) => kind === 'singleSubstitution') &&
      !Object.values(lookupFlag ?? {}).some(Boolean)
    if (!isPlain || rule.kind !== 'singleSubstitution') return null
    const targets = listGlyphs(rule.target)
    const forms = resolve(rule.replacement)
    if (forms.length === 1) return forms[0]
    return forms.length === targets.length
      ? forms[targets.indexOf(glyphId)]
      : null
  }

  // Features of one language add up, wherever they are listed.
  const idsByLanguage = new Map<string, Set<string>>()
  for (const { tag, isActive, entries } of state.features) {
    if (tag !== TAG || !isActive) continue
    for (const { script, language, lookupIds } of entries) {
      const key = `${script} ${language}`
      const ids = idsByLanguage.get(key) ?? new Set()
      lookupIds.forEach((id) => ids.add(id))
      idsByLanguage.set(key, ids)
    }
  }
  const lookupLists = [...idsByLanguage.values()].map((ids) =>
    [...ids].sort(
      (left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0)
    )
  )
  const applyLookups = (ids: string[], glyphId: string) =>
    ids.reduce<string | null>((current, id) => {
      const lookup = lookups.get(id)
      return current !== null && lookup?.editable
        ? applyLookup(lookup, current)
        : null
    }, glyphId)

  // The language of the text is not known, so all have to agree.
  return (glyphId) => {
    const [first = glyphId, ...others] = lookupLists.map((ids) =>
      applyLookups(ids, glyphId)
    )
    return others.every((result) => result === first) ? first : null
  }
}

// The font holds the rules of both, in an order that is not known here.
const join =
  (left: Substitute, right: Substitute): Substitute =>
  (glyphId) => {
    const [a, b] = [left(glyphId), right(glyphId)]
    if (a === null || b === null) return null
    if (a === glyphId) return left(b) === b ? b : null
    return b === glyphId && right(a) === a ? a : null
  }

const makeSubstitute = (state: OpenTypeFeaturesState): Substitute => {
  const isIn = (text: string | undefined) =>
    /\bfeature\s+vert\b[^;{]*\{/.test(stripComments(text ?? ''))
  const hasFeature = state.features.some(({ tag }) => tag === TAG)
  if (!hasFeature && !isIn(getRawFeatureText(state))) {
    // Until there is such a feature, the name tells what is meant.
    return (glyphId) => `${glyphId}.${TAG}`
  }
  const rules = readSubstitute(state)
  // Text that could not be read as rules is written into the font as it is.
  const text = getRawFeatureText(state, { includeDisabled: false })
  return text && isIn(text) && !isRawFeatureTextClassified(state)
    ? join(rules, readVerticalRules(text, TAG))
    : rules
}

const getSubstitute = (state: OpenTypeFeaturesState) => {
  const known = substituteByState.get(state)
  if (known) return known
  const substitute = makeSubstitute(state)
  const results = new Map<string, string | null>()
  const remember: Substitute = (glyphId) => {
    let result = results.get(glyphId)
    if (result === undefined) {
      result = substitute(glyphId)
      results.set(glyphId, result)
    }
    return result
  }
  substituteByState.set(state, remember)
  return remember
}

type Font = Pick<FontData, 'glyphs' | 'openTypeFeatures'>

// The glyph that takes the place of this one in a column.
export const findVerticalAlternate = (
  fontData: Font | null | undefined,
  glyphId: string
): string | null => {
  if (!fontData) return null
  const state = fontData.openTypeFeatures
  const alternate = state ? getSubstitute(state)(glyphId) : `${glyphId}.${TAG}`
  return alternate && alternate !== glyphId && fontData.glyphs[alternate]
    ? alternate
    : null
}

// Whether the font may set another form that cannot be told here.
export const isVerticalFormUnknown = (
  fontData: Font | null | undefined,
  glyphId: string
) =>
  Boolean(
    fontData?.openTypeFeatures &&
    getSubstitute(fontData.openTypeFeatures)(glyphId) === null
  )
