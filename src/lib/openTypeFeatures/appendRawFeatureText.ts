import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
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
  const separate = isRawFeatureTextClassified(withPrefix)
    ? withPrefix
    : readText(withoutText, text)
  if (
    isRawFeatureTextClassified(separate) &&
    separate.sourceSections.every(
      ({ id, recordRefs }) =>
        id !== RAW_FEATURE_TEXT_SOURCE_ID || recordRefs.length === 0
    )
  ) {
    return state
  }

  const isClassified = isRawFeatureTextClassified(state)
  if (existing && isClassified && !sourceTextStillDescribes(state, existing)) {
    return separate
  }
  const joined = readText(state, existing ? `${existing}\n\n${text}` : text)
  // Code that cannot be read must not turn the rules back into code.
  return isClassified && !isRawFeatureTextClassified(joined) ? separate : joined
}
