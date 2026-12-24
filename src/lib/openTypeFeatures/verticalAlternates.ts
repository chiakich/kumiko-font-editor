import type { FontData } from '@/domain'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures/types'

const TAG = 'vert'

interface VerticalRules {
  // Turned off, or written so that the font answers for itself.
  isOff: boolean
  alternates: ReadonlyMap<string, string>
}

const rulesByState = new WeakMap<OpenTypeFeaturesState, VerticalRules>()

const readRules = (state: OpenTypeFeaturesState): VerticalRules => {
  const features = state.features.filter(({ tag }) => tag === TAG)
  const lookupIds = features
    .filter(({ isActive }) => isActive)
    .flatMap(({ entries }) => entries.flatMap((entry) => entry.lookupIds))
  const lookups = new Map(state.lookups.map((lookup) => [lookup.id, lookup]))
  const classes = new Map(state.glyphClasses.map((item) => [item.id, item]))
  const alternates = new Map<string, string>()
  for (const id of new Set(lookupIds)) {
    for (const rule of lookups.get(id)?.rules ?? []) {
      if (rule.kind !== 'singleSubstitution') continue
      const { target, replacement } = rule
      const glyphs =
        target.kind === 'glyph'
          ? [target.glyph]
          : (classes.get(target.classId)?.glyphs ?? [])
      for (const glyph of glyphs) {
        if (!alternates.has(glyph)) alternates.set(glyph, replacement)
      }
    }
  }
  return {
    isOff: features.length > 0 && features.every(({ isActive }) => !isActive),
    alternates,
  }
}

const getRules = (state: OpenTypeFeaturesState | undefined) => {
  if (!state) return null
  const known = rulesByState.get(state)
  if (known) return known
  const rules = readRules(state)
  rulesByState.set(state, rules)
  return rules
}

type Font = Pick<FontData, 'glyphs' | 'openTypeFeatures'>

// The glyph that takes the place of this one in a column.
export const findVerticalAlternate = (
  fontData: Font | null | undefined,
  glyphId: string
): string | null => {
  if (!fontData) return null
  const rules = getRules(fontData.openTypeFeatures)
  if (rules?.isOff) return null
  // Where the feature has no rule yet, the name tells what was meant.
  const alternate = rules?.alternates.get(glyphId) ?? `${glyphId}.${TAG}`
  return alternate !== glyphId && fontData.glyphs[alternate] ? alternate : null
}
