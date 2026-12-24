import type { FontData } from '@/domain'
import {
  getRawFeatureText,
  isRawFeatureTextClassified,
} from '@/lib/openTypeFeatures/rawFeatureSnippets'
import type {
  GlyphSelector,
  LookupRecord,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'

const TAG = 'vert'

// Takes a glyph to the one that the font sets, null where only the font knows.
type Substitute = (glyphId: string) => string | null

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
  const matches = (selector: GlyphSelector, glyphId: string) =>
    selector.kind === 'glyph'
      ? selector.glyph === glyphId
      : Boolean(classes.get(selector.classId)?.glyphs.includes(glyphId))

  const applyLookup = (
    { rules, lookupFlag }: LookupRecord,
    glyphId: string
  ): string | null => {
    const rule = rules.find((item) =>
      listRuleSelectors(item).some((selector) => matches(selector, glyphId))
    )
    if (!rule) return glyphId
    const isPlain =
      rules.every(({ kind }) => kind === 'singleSubstitution') &&
      !Object.values(lookupFlag ?? {}).some(Boolean)
    return isPlain && rule.kind === 'singleSubstitution'
      ? rule.replacement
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
    const [first = null, ...others] = lookupLists.map((ids) =>
      applyLookups(ids, glyphId)
    )
    return others.every((result) => result === first) ? first : null
  }
}

const makeSubstitute = (state: OpenTypeFeaturesState): Substitute => {
  const isInText = /\bfeature\s+vert\b/.test(getRawFeatureText(state) ?? '')
  const hasFeature = state.features.some(({ tag }) => tag === TAG)
  // Until there is such a feature, the name tells what is meant.
  if (!isInText && !hasFeature) return (glyphId) => `${glyphId}.${TAG}`
  // Text that could not be read as rules is written into the font as it is.
  return hasFeature && (!isInText || isRawFeatureTextClassified(state))
    ? readSubstitute(state)
    : () => null
}

const getSubstitute = (state: OpenTypeFeaturesState) => {
  const known = substituteByState.get(state)
  if (known) return known
  const substitute = makeSubstitute(state)
  substituteByState.set(state, substitute)
  return substitute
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
