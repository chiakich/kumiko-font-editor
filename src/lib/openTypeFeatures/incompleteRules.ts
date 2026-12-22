import type {
  GlyphSelector,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'

type HasContent = (selector: GlyphSelector) => boolean

// A rule the user is still filling in (blank glyph fields, or a class without
// glyphs) is left out of the font: written out, it would be invalid FEA.
export const isRuleIncomplete = (
  rule: Rule,
  hasContent: HasContent
): boolean => {
  const isBlank = (glyph: string) => !glyph.trim()
  switch (rule.kind) {
    case 'singleSubstitution':
      return !hasContent(rule.target) || isBlank(rule.replacement)
    case 'multipleSubstitution':
      return (
        isBlank(rule.target) ||
        rule.replacement.length === 0 ||
        rule.replacement.some(isBlank)
      )
    case 'alternateSubstitution':
      return (
        isBlank(rule.target) ||
        rule.alternates.length === 0 ||
        rule.alternates.some(isBlank)
      )
    case 'ligatureSubstitution':
      return (
        rule.components.length < 2 ||
        rule.components.some(isBlank) ||
        isBlank(rule.replacement)
      )
    case 'pairPositioning':
      return !hasContent(rule.left) || !hasContent(rule.right)
    case 'singlePositioning':
      return !hasContent(rule.target)
    case 'contextualSubstitution':
    case 'contextualPositioning': {
      const context = [...rule.backtrack, ...rule.lookahead]
      return (
        !context.every(hasContent) ||
        !rule.input.every((input) => hasContent(input.selector)) ||
        // Just added. An imported one keeps later rules from applying.
        (rule.meta.origin === 'manual' &&
          context.length === 0 &&
          rule.input.every((input) => !input.lookupIds?.length))
      )
    }
    case 'reverseChainingSingleSubstitution':
      return (
        ![...rule.backtrack, rule.target, ...rule.lookahead].every(
          hasContent
        ) || isBlank(rule.replacement)
      )
    case 'markToBase':
      return !hasContent(rule.baseGlyphs)
    case 'markToMark':
      return !hasContent(rule.baseMarks)
    case 'markToLigature':
      return !hasContent(rule.ligatures)
    case 'cursivePositioning':
      return !hasContent(rule.glyphs)
  }
}

export const createIncompleteRuleCheck = (
  state: Pick<OpenTypeFeaturesState, 'glyphClasses'>
) => {
  const emptyClassIds = new Set(
    state.glyphClasses
      .filter((glyphClass) => glyphClass.glyphs.length === 0)
      .map((glyphClass) => glyphClass.id)
  )
  return (rule: Rule) =>
    isRuleIncomplete(rule, (selector) =>
      selector.kind === 'glyph'
        ? selector.glyph.trim().length > 0
        : !emptyClassIds.has(selector.classId)
    )
}
