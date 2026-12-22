import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import { dropRepeatedPositioning } from '@/lib/openTypeFeatures/repeatedPositioning'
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
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures/types'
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

export const appendRawFeatureText = (
  state: OpenTypeFeaturesState,
  addedText: string
): OpenTypeFeaturesState => {
  const existing = getRawFeatureText(state)?.trimEnd()
  const known = new Set(state.rawFeatureSnippets?.map(({ text }) => text))
  const snippets = splitRawFeatureTextIntoSnippets(addedText)
  const text = joinRawFeatureSnippets(
    snippets.filter((snippet) => !known.has(snippet.text))
  )
  if (!text) {
    return state
  }
  // The project may use a class name of the known part for something else.
  const textWithPrefix = joinRawFeatureSnippets(
    snippets.filter(
      (snippet) => snippet.kind === 'prefix' || !known.has(snippet.text)
    )
  )
  // Reading the old text again would undo edits made to its rules.
  const withoutText: OpenTypeFeaturesState = {
    ...state,
    rawFeatureText: undefined,
    rawFeatureSnippets: undefined,
    sourceSections: state.sourceSections.filter(
      (section) => section.id !== RAW_FEATURE_TEXT_SOURCE_ID
    ),
  }
  const withPrefix = readText(withoutText, textWithPrefix)
  const added = isRawFeatureTextClassified(withPrefix)
    ? withPrefix
    : readText(
        withoutText,
        [...(textWithPrefix.match(CLASS_DEFINITION) ?? []), text].join('\n')
      )
  const isClassified = isRawFeatureTextClassified(state)
  const isUnedited =
    Boolean(existing) &&
    isClassified &&
    sourceTextStillDescribes(state, existing!)
  const { state: separate, hasRepeats } = dropRepeatedPositioning(
    withoutText,
    added,
    isUnedited
  )
  if (
    isRawFeatureTextClassified(separate) &&
    describeRules(separate) === describeRules(state)
  ) {
    return state
  }

  if (isClassified && (hasRepeats || (existing && !isUnedited))) {
    return separate
  }
  const joined = readText(state, existing ? `${existing}\n\n${text}` : text)
  // Code that cannot be read must not turn the rules back into code.
  return isClassified && !isRawFeatureTextClassified(joined) ? separate : joined
}
