import type { Rule } from '@/lib/openTypeFeatures/types'

const getInput = (rule: Rule) => {
  switch (rule.kind) {
    case 'singleSubstitution':
    case 'singlePositioning':
      return rule.target.kind === 'glyph' ? rule.target.glyph : null
    case 'multipleSubstitution':
    case 'alternateSubstitution':
      return rule.target
    case 'ligatureSubstitution':
      return rule.components.join(' ')
    default:
      return null
  }
}

// Fonts may repeat a glyph in a later subtable, where shapers never look.
// fontTools refuses a second rule for it.
export const withoutShadowedRules = (rules: Rule[]) => {
  const inputs = new Set<string>()
  return rules.filter((rule) => {
    const input = getInput(rule)
    if (input === null) return true
    const key = `${rule.kind} ${input}`
    if (rule.meta.origin === 'imported' && inputs.has(key)) return false
    inputs.add(key)
    return true
  })
}
