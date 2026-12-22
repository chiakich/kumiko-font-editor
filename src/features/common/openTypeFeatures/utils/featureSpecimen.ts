import type { FontData } from '@/domain'
import {
  getFeatureGroup,
  type FeatureEntry,
  type GlyphSelector,
  type OpenTypeFeaturesState,
  type Rule,
} from '@/lib/openTypeFeatures'

const MAX_SINGLE_GLYPHS = 6
const MAX_RUNS = 3

const DIGITS = '0123456789'
const FIXED_SAMPLES: Record<string, string> = {
  frac: '1/2 3/4',
  afrc: '1/2 3/4',
  zero: '100',
}

interface SampleRun {
  glyphs: string[]
  // Whether the glyphs only do something next to each other.
  isSequence: boolean
}

export interface FeatureSample {
  // In the syntax of the preview field.
  text: string
  language: Pick<FeatureEntry, 'script' | 'language'> | null
}

const getCharacter = (fontData: FontData, glyphId: string) => {
  const codePoint = Number.parseInt(
    fontData.glyphs[glyphId]?.unicodes?.[0] ?? '',
    16
  )
  return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : null
}

const isDefaultLanguage = (language: string) =>
  language.trim().toLowerCase() === 'dflt'

const getRuleRun = (
  rule: Rule,
  pick: (selector: GlyphSelector) => string | null,
  pickMark: (anchors: Record<string, unknown>) => string | null
): SampleRun | null => {
  const sequence = (glyphs: Array<string | null>) =>
    glyphs.length > 0 && glyphs.every((glyph) => glyph !== null)
      ? { glyphs: glyphs as string[], isSequence: true }
      : null
  const single = (glyph: string | null) =>
    glyph ? { glyphs: [glyph], isSequence: false } : null
  switch (rule.kind) {
    case 'singleSubstitution':
    case 'singlePositioning':
      return single(pick(rule.target))
    case 'multipleSubstitution':
    case 'alternateSubstitution':
      return single(rule.target)
    case 'ligatureSubstitution':
      return sequence(rule.components)
    case 'pairPositioning':
      return sequence([pick(rule.left), pick(rule.right)])
    case 'contextualSubstitution':
    case 'contextualPositioning':
      return sequence([
        ...rule.backtrack.map(pick),
        ...rule.input.map((input) => pick(input.selector)),
        ...rule.lookahead.map(pick),
      ])
    case 'reverseChainingSingleSubstitution':
      return sequence([
        ...rule.backtrack.map(pick),
        pick(rule.target),
        ...rule.lookahead.map(pick),
      ])
    case 'markToBase':
      return sequence([pick(rule.baseGlyphs), pickMark(rule.anchors)])
    case 'markToMark':
      return sequence([pick(rule.baseMarks), pickMark(rule.anchors)])
    case 'markToLigature':
      return sequence([
        pick(rule.ligatures),
        pickMark(rule.componentAnchors[0] ?? {}),
      ])
    case 'cursivePositioning':
      return sequence([pick(rule.glyphs), pick(rule.glyphs)])
  }
}

// Text on which the rules of a feature do something. Empty when the feature
// only exists as raw text.
export const buildFeatureSample = (
  fontData: FontData,
  state: OpenTypeFeaturesState,
  tag: string
): FeatureSample => {
  const entries = state.features
    .filter((feature) => feature.tag === tag)
    .flatMap((feature) => feature.entries)
    .filter((entry) => entry.lookupIds.length > 0)
  const defaultEntry = entries.find((entry) =>
    isDefaultLanguage(entry.language)
  )
  const localEntry = entries.find((entry) => !isDefaultLanguage(entry.language))
  const entry =
    tag === 'locl' ? (localEntry ?? defaultEntry) : (defaultEntry ?? localEntry)
  const language =
    entry && entry === localEntry
      ? { script: entry.script, language: entry.language }
      : null
  if (!entry) {
    return { text: '', language }
  }

  const fixed =
    FIXED_SAMPLES[tag] ??
    (['lnum', 'onum', 'tnum', 'pnum'].includes(tag) &&
    getFeatureGroup(tag) === 'figures'
      ? DIGITS
      : null)
  if (fixed) {
    const encoded = new Set(
      Object.keys(fontData.glyphs).map((id) => getCharacter(fontData, id))
    )
    if ([...fixed].every((character) => encoded.has(character))) {
      return { text: fixed, language }
    }
  }

  const pickEncoded = (glyphIds: readonly string[]) =>
    glyphIds.find((id) => getCharacter(fontData, id) !== null) ??
    glyphIds[0] ??
    null
  const pick = (selector: GlyphSelector) =>
    selector.kind === 'glyph'
      ? selector.glyph || null
      : pickEncoded(
          state.glyphClasses.find((item) => item.id === selector.classId)
            ?.glyphs ?? []
        )
  const pickMark = (anchors: Record<string, unknown>) =>
    pickEncoded(
      state.markClasses
        .filter((markClass) => markClass.id in anchors)
        .flatMap((markClass) => markClass.marks.map((mark) => mark.glyph))
    )

  const lookupById = new Map(state.lookups.map((lookup) => [lookup.id, lookup]))
  const runs: SampleRun[] = []
  const seen = new Set<string>()
  for (const lookupId of new Set(entry.lookupIds)) {
    let perLookup = 0
    for (const rule of lookupById.get(lookupId)?.rules ?? []) {
      const run = getRuleRun(rule, pick, pickMark)
      const key = run?.glyphs.join(' ')
      if (!run || !key || seen.has(key)) {
        continue
      }
      seen.add(key)
      runs.push(run)
      perLookup += 1
      if (perLookup >= (run.isSequence ? MAX_RUNS : MAX_SINGLE_GLYPHS)) {
        break
      }
    }
  }

  // Glyphs without a character stay outside substitution in the preview.
  const typeable = runs.filter((run) =>
    run.glyphs.every((id) => getCharacter(fontData, id) !== null)
  )
  const usable = typeable.length > 0 ? typeable : runs
  const sequences = usable.filter((run) => run.isSequence).slice(0, MAX_RUNS)
  const singles = usable
    .filter((run) => !run.isSequence)
    .slice(0, MAX_SINGLE_GLYPHS)
  const toText = (run: SampleRun) =>
    run.glyphs.map((id) => getCharacter(fontData, id) ?? `/${id} `).join('')
  return {
    text: [...sequences.map(toText), singles.map(toText).join('')]
      .filter(Boolean)
      .join(' '),
    language,
  }
}
