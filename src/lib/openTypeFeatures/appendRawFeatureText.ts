import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import {
  listRepeatedFeatures,
  withoutFeatures,
} from '@/lib/openTypeFeatures/repeatedPositioning'
import {
  RAW_FEATURE_TEXT_SOURCE_ID,
  setRawFeatureTextSource,
} from '@/lib/openTypeFeatures/featureSourceSections'
import {
  getRawFeatureText,
  isRawFeatureTextClassified,
  joinRawFeatureSnippets,
  splitRawFeatureTextIntoSnippets,
} from '@/lib/openTypeFeatures/rawFeatureSnippets'
import type {
  OpenTypeFeaturesState,
  RawFeatureSnippet,
} from '@/lib/openTypeFeatures/types'
import { sourceTextStillDescribes } from '@/lib/openTypeFeatures/ufoFeatureText'

const origin = 'manual-input' as const
const CLASS_DEFINITION = /@[\w.-]+\s*=[^;]*;/g

const describeRules = (state: OpenTypeFeaturesState) =>
  JSON.stringify([
    state.languagesystems,
    state.glyphClasses.map(({ id }) => id),
    state.markClasses.map(({ id }) => id),
    state.lookups.map(({ id, rules }) => [id, rules]),
    state.features.map(({ id }) => id),
    state.gdef,
  ])

const readText = (state: OpenTypeFeaturesState, text: string) =>
  classifyRawFeatureTextSource(
    setRawFeatureTextSource(state, text, { origin }),
    {
      origin,
    }
  )

const withoutText = (state: OpenTypeFeaturesState): OpenTypeFeaturesState => ({
  ...state,
  rawFeatureText: undefined,
  rawFeatureSnippets: undefined,
  sourceSections: state.sourceSections.filter(
    (section) => section.id !== RAW_FEATURE_TEXT_SOURCE_ID
  ),
})

// Reads only the added part: reading the old text again would undo edits made
// to its rules.
const readAdded = (
  state: OpenTypeFeaturesState,
  snippets: RawFeatureSnippet[]
) => {
  const known = new Set(state.rawFeatureSnippets?.map(({ text }) => text))
  const text = joinRawFeatureSnippets(
    snippets.filter((snippet) => !known.has(snippet.text))
  )
  if (!text) return null
  // The project may use a class name of the known part for something else.
  const textWithPrefix = joinRawFeatureSnippets(
    snippets.filter(
      (snippet) => snippet.kind === 'prefix' || !known.has(snippet.text)
    )
  )
  const base = withoutText(state)
  const withPrefix = readText(base, textWithPrefix)
  return {
    text,
    state: isRawFeatureTextClassified(withPrefix)
      ? withPrefix
      : readText(
          base,
          [...(textWithPrefix.match(CLASS_DEFINITION) ?? []), text].join('\n')
        ),
  }
}

// Features that move glyphs the project already moves differently, so somebody
// has to say which ones to keep.
export const listConflictingFeatures = (
  state: OpenTypeFeaturesState,
  addedText: string
) => {
  const added = readAdded(state, splitRawFeatureTextIntoSnippets(addedText))
  return added
    ? listRepeatedFeatures(state, added.state)
        .filter(({ isSame }) => !isSame)
        .map(({ tag }) => tag)
    : []
}

export const appendRawFeatureText = (
  project: OpenTypeFeaturesState,
  addedText: string,
  replacedTags: string[] = []
): OpenTypeFeaturesState => {
  const allSnippets = splitRawFeatureTextIntoSnippets(addedText)
  const first = readAdded(project, allSnippets)
  if (!first) return project
  const newTags = new Set(
    first.state.features.slice(project.features.length).map(({ tag }) => tag)
  )
  const repeated = new Set([
    ...listRepeatedFeatures(project, first.state).map(({ tag }) => tag),
    // Read as exactly what the project has.
    ...project.features
      .map(({ tag }) => tag)
      .filter(
        (tag) => isRawFeatureTextClassified(first.state) && !newTags.has(tag)
      ),
  ])
  const replaced = new Set(replacedTags.filter((tag) => repeated.has(tag)))
  const snippets = allSnippets.filter(
    ({ tag }) => !tag || !repeated.has(tag) || replaced.has(tag)
  )
  const state = withoutFeatures(project, replaced)
  const added = repeated.size > 0 ? readAdded(state, snippets) : first
  if (
    !added ||
    (isRawFeatureTextClassified(added.state) &&
      describeRules(added.state) === describeRules(project))
  ) {
    return project
  }

  const existing = getRawFeatureText(state)?.trimEnd()
  const isClassified = isRawFeatureTextClassified(state)
  if (existing && isClassified && !sourceTextStillDescribes(state, existing)) {
    return added.state
  }
  const joined = readText(
    state,
    existing ? `${existing}\n\n${added.text}` : added.text
  )
  // Code that cannot be read must not turn the rules back into code.
  return isClassified && !isRawFeatureTextClassified(joined)
    ? added.state
    : joined
}
