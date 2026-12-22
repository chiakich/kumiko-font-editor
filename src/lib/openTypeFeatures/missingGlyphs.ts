import { keepGdefGlyphs } from '@/lib/openTypeFeatures/gdefGlyphs'
import { createIncompleteRuleCheck } from '@/lib/openTypeFeatures/incompleteRules'
import { splitGlyphList } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type {
  AnchorPoint,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'

// Ends the id of every diagnostic about a glyph the font does not have.
export const MISSING_GLYPH = 'missing-glyph'

type HasGlyph = (glyphId: string) => boolean

// The names a class or rule uses can also be classes, lists and ranges.
export const listMissingGlyphs = (
  name: string,
  hasGlyph: HasGlyph
): string[] => {
  if (!name.trim() || name.startsWith('@') || hasGlyph(name)) return []
  if (name.startsWith('[')) {
    return splitGlyphList(name.slice(1, -1)).flatMap((item) =>
      listMissingGlyphs(item, hasGlyph)
    )
  }
  const isRange = [...name.matchAll(/-/g)].some(
    ({ index }) =>
      (index === 0 && name.length === 1) ||
      (hasGlyph(name.slice(0, index)) && hasGlyph(name.slice(index + 1)))
  )
  return isRange ? [] : [name]
}

const GLYPH_FIELDS = new Set([
  'glyph',
  'target',
  'left',
  'right',
  'replacement',
  'components',
  'alternates',
  'backtrack',
  'input',
  'lookahead',
  'selector',
  'baseGlyphs',
  'baseMarks',
  'ligatures',
  'glyphs',
])

const mapGlyphNames = <T>(value: T, map: (name: string) => string): T => {
  const visit = (item: unknown): unknown => {
    if (typeof item === 'string') return map(item)
    if (Array.isArray(item)) return item.map(visit)
    if (!item || typeof item !== 'object') return item
    return Object.fromEntries(
      Object.entries(item).map(([key, field]) => [
        key,
        GLYPH_FIELDS.has(key) ? visit(field) : field,
      ])
    )
  }
  return visit(value) as T
}

// What of the features a font can hold. A rule without one of its glyphs is
// left with a blank, which keeps it out of the generated text.
export const withoutMissingGlyphs = (
  state: OpenTypeFeaturesState,
  hasGlyph: HasGlyph
): OpenTypeFeaturesState => {
  const emptyClassNames = new Set<string>()
  const keepName = (name: string): string => {
    if (name.startsWith('[')) {
      const kept = splitGlyphList(name.slice(1, -1))
        .map(keepName)
        .filter(Boolean)
      return kept.length > 0 ? `[${kept.join(' ')}]` : ''
    }
    return emptyClassNames.has(name) ||
      listMissingGlyphs(name, hasGlyph).length > 0
      ? ''
      : name
  }

  let { glyphClasses } = state
  const markClasses = state.markClasses.map((markClass) => ({
    ...markClass,
    marks: markClass.marks.filter(({ glyph }) => keepName(glyph)),
  }))
  const emptyMarkClassIds = new Set(
    markClasses.filter(({ marks }) => marks.length === 0).map(({ id }) => id)
  )
  for (let size = -1; size !== emptyClassNames.size; ) {
    size = emptyClassNames.size
    glyphClasses = glyphClasses.map((item) => ({
      ...item,
      glyphs: item.glyphs.map(keepName).filter(Boolean),
    }))
    for (const { name, glyphs } of glyphClasses) {
      if (glyphs.length === 0) emptyClassNames.add(name)
    }
    for (const { id, name } of markClasses) {
      if (emptyMarkClassIds.has(id)) emptyClassNames.add(name)
    }
  }

  const keepAnchors = (anchors: Record<string, AnchorPoint>) => {
    const entries = Object.entries(anchors)
    const kept = entries.filter(([id]) => !emptyMarkClassIds.has(id))
    return entries.length > 0 && kept.length === 0
      ? null
      : Object.fromEntries(kept)
  }
  const keepRule = (rule: Rule): Rule[] => {
    const next = mapGlyphNames(rule, keepName)
    if (next.kind === 'alternateSubstitution') {
      return [{ ...next, alternates: next.alternates.filter(Boolean) }]
    }
    if (next.kind === 'markToBase' || next.kind === 'markToMark') {
      const anchors = keepAnchors(next.anchors)
      return anchors ? [{ ...next, anchors }] : []
    }
    if (next.kind === 'markToLigature') {
      const componentAnchors = next.componentAnchors
        .map(keepAnchors)
        .filter((item) => item !== null)
      return componentAnchors.length === next.componentAnchors.length
        ? [{ ...next, componentAnchors }]
        : []
    }
    return [next]
  }

  const wasIncomplete = createIncompleteRuleCheck(state)
  const isWritten = new Set(
    state.lookups
      .filter(({ rules }) => !rules.every(wasIncomplete))
      .map(({ id }) => id)
  )
  let lookups = state.lookups.map((lookup) => ({
    ...lookup,
    rules: lookup.rules.flatMap(keepRule),
  }))
  // A contextual rule still applies, without the lookups that have no rule left.
  for (let hasChanged = true; hasChanged; ) {
    const isIncomplete = createIncompleteRuleCheck({ glyphClasses })
    const lost = new Set(
      lookups
        .filter(
          ({ id, rules }) => isWritten.has(id) && rules.every(isIncomplete)
        )
        .map(({ id }) => id)
    )
    hasChanged = lost.size > 0
    lost.forEach((id) => isWritten.delete(id))
    if (hasChanged) {
      lookups = lookups.map((lookup) => ({
        ...lookup,
        rules: lookup.rules.map((rule) =>
          rule.kind === 'contextualSubstitution' ||
          rule.kind === 'contextualPositioning'
            ? {
                ...rule,
                input: rule.input.map((input) => ({
                  ...input,
                  lookupIds: input.lookupIds?.filter((id) => !lost.has(id)),
                })),
              }
            : rule
        ),
      }))
    }
  }

  return {
    ...state,
    glyphClasses,
    markClasses,
    lookups,
    gdef: keepGdefGlyphs(state.gdef, hasGlyph),
  }
}
