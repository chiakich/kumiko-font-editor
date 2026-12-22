import type {
  GlyphsDocument,
  OpenStepValue,
} from '@/lib/fontFormats/glyphsDocument'
import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures/defaults'
import { setRawFeatureSnippetsSource } from '@/lib/openTypeFeatures/featureSourceSections'
import { generateFea } from '@/lib/openTypeFeatures/generateFea'
import {
  blankRange,
  collectFeatureBlocks,
} from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import { hasExportableFeatureText } from '@/lib/openTypeFeatures/ufoFeatureText'
import { toStableIdPart } from '@/lib/openTypeFeatures/ids'
import type {
  OpenTypeFeaturesState,
  RawFeatureSnippet,
} from '@/lib/openTypeFeatures/types'

type Raw = Record<string, OpenStepValue | undefined>

const asRecord = (value: OpenStepValue | undefined): Raw =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {}

const asText = (value: OpenStepValue | undefined): string =>
  typeof value === 'string' ? value : ''

const asFlag = (value: OpenStepValue | undefined): boolean =>
  value === 1 || value === '1' || value === true

const FEATURE_TAG_PATTERN = /^[A-Za-z0-9]{4}$/

// Notes, and the names of a stylistic set in Glyphs 3.
const readExtras = ({ notes, labels }: Raw) => ({
  ...(asText(notes) ? { glyphsNotes: asText(notes) } : {}),
  ...(Array.isArray(labels) ? { glyphsLabels: labels } : {}),
})

const writeExtras = ({ meta }: Partial<RawFeatureSnippet> = {}) => ({
  ...(typeof meta?.glyphsNotes === 'string' ? { notes: meta.glyphsNotes } : {}),
  ...(Array.isArray(meta?.glyphsLabels)
    ? { labels: meta.glyphsLabels as OpenStepValue[] }
    : {}),
})

const indentFeatureBody = (code: string) =>
  code
    .replace(/\s+$/, '')
    .split('\n')
    .map((line) => (line.trim() ? `  ${line}` : ''))
    .join('\n')

/**
 * Converts the Glyphs document's `classes`, `featurePrefixes`, and
 * `features` lists into raw feature snippets. Glyphs stores feature code
 * without the `feature xxxx { ... } xxxx;` wrapper, so feature snippets are
 * wrapped on import and unwrapped again on export. Glyphs 2 uses `name` for
 * the feature tag, Glyphs 3 uses `tag`; both are accepted.
 */
export const buildRawFeatureSnippetsFromGlyphsDocument = (
  document: Pick<GlyphsDocument, 'classes' | 'featurePrefixes' | 'features'>
): RawFeatureSnippet[] => {
  const snippets: RawFeatureSnippet[] = []
  const usedIds = new Set<string>()

  const makeUniqueId = (baseId: string) => {
    let id = baseId
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${baseId}_${suffix}`
      suffix += 1
    }
    usedIds.add(id)
    return id
  }

  ;(document.classes ?? []).map(asRecord).forEach((entry, index) => {
    const name = asText(entry.name) || `Class${index + 1}`
    const code = asText(entry.code).trim()
    if (!code) return
    snippets.push({
      ...(asFlag(entry.disabled) ? { disabled: true } : {}),
      id: makeUniqueId(`snippet_class_${toStableIdPart(name)}`),
      kind: 'prefix',
      name: `@${name}`,
      text: `@${name} = [${code}];`,
      meta: {
        glyphsKind: 'class',
        glyphsName: name,
        ...(asFlag(entry.automatic) ? { glyphsAutomatic: true } : {}),
        ...readExtras(entry),
      },
    })
  })
  ;(document.featurePrefixes ?? []).map(asRecord).forEach((entry, index) => {
    const name = asText(entry.name) || `Prefix ${index + 1}`
    const code = asText(entry.code).trim()
    if (!code) return
    snippets.push({
      ...(asFlag(entry.disabled) ? { disabled: true } : {}),
      id: makeUniqueId(`snippet_prefix_${toStableIdPart(name)}`),
      kind: 'prefix',
      name,
      text: code,
      meta: {
        glyphsKind: 'prefix',
        glyphsName: name,
        ...(asFlag(entry.automatic) ? { glyphsAutomatic: true } : {}),
        ...readExtras(entry),
      },
    })
  })
  ;(document.features ?? []).map(asRecord).forEach((entry, index) => {
    const tag = asText(entry.tag) || asText(entry.name)
    const code = asText(entry.code).replace(/\s+$/, '')
    const isDisabled = asFlag(entry.disabled)
    if (!FEATURE_TAG_PATTERN.test(tag)) return
    if (!code.trim() && !isDisabled) return
    snippets.push({
      id: makeUniqueId(`snippet_feature_${toStableIdPart(tag)}`),
      kind: 'feature',
      tag,
      text: `feature ${tag} {\n${indentFeatureBody(code)}\n} ${tag};`,
      ...(isDisabled ? { disabled: true } : {}),
      meta: {
        glyphsKind: 'feature',
        glyphsIndex: index,
        ...(asFlag(entry.automatic) ? { glyphsAutomatic: true } : {}),
        ...readExtras(entry),
      },
    })
  })

  return snippets
}

const unwrapFeatureText = (text: string): string => {
  const match = text.match(
    /^\s*feature\s+[A-Za-z0-9]{4}\s*\{\n?([\s\S]*?)\n?\}\s*[A-Za-z0-9]{4}\s*;\s*$/
  )
  if (!match) return text
  return match[1]
    .split('\n')
    .map((line) => (line.startsWith('  ') ? line.slice(2) : line))
    .join('\n')
}

export interface GlyphsFeatureFields {
  classes: OpenStepValue[]
  featurePrefixes: OpenStepValue[]
  features: OpenStepValue[]
}

const CLASS_SNIPPET_TEXT_PATTERN = /^@[A-Za-z0-9_.-]+\s*=\s*\[([\s\S]*)\]\s*;$/

const buildFieldsFromSnippets = (
  snippets: readonly RawFeatureSnippet[]
): GlyphsFeatureFields => {
  const fields: GlyphsFeatureFields = {
    classes: [],
    featurePrefixes: [],
    features: [],
  }

  snippets.forEach((snippet, index) => {
    const flags = {
      ...(snippet.meta?.glyphsAutomatic === true ? { automatic: 1 } : {}),
      ...(snippet.disabled ? { disabled: 1 } : {}),
    }
    const extras = writeExtras(snippet)
    if (snippet.kind === 'feature') {
      const tag = snippet.tag ?? `fea${index}`
      const body = unwrapFeatureText(snippet.text)
      fields.features.push({
        ...flags,
        name: tag,
        code: body.trim() ? `${body}\n` : '',
        ...extras,
      })
      return
    }

    if (snippet.meta?.glyphsKind === 'class') {
      const classMatch = snippet.text.trim().match(CLASS_SNIPPET_TEXT_PATTERN)
      const name =
        typeof snippet.meta.glyphsName === 'string'
          ? snippet.meta.glyphsName
          : (snippet.name?.replace(/^@/, '') ?? `Class${index + 1}`)
      if (classMatch) {
        fields.classes.push({
          ...flags,
          name,
          code: classMatch[1].trim(),
          ...extras,
        })
        return
      }
    }

    fields.featurePrefixes.push({
      ...flags,
      ...extras,
      name:
        (typeof snippet.meta?.glyphsName === 'string'
          ? snippet.meta.glyphsName
          : snippet.name) ?? `Kumiko prefix ${index + 1}`,
      code: `${snippet.text.trim()}\n`,
    })
  })

  return fields
}

const setAllActive = (state: OpenTypeFeaturesState): OpenTypeFeaturesState => ({
  ...state,
  features: state.features.map((feature) => ({ ...feature, isActive: true })),
})

// Whether the snippets still hold everything the project does.
const snippetsDescribe = (
  state: OpenTypeFeaturesState,
  snippets: RawFeatureSnippet[]
) => {
  const expected = generateFea(setAllActive(state)).text
  const read = (texts: RawFeatureSnippet[]) =>
    generateFea(
      classifyRawFeatureTextSource(
        setRawFeatureSnippetsSource(createEmptyOpenTypeFeaturesState(), texts)
      )
    ).text
  return (
    read(
      snippets.map((item) =>
        item.kind === 'feature' && unwrapFeatureText(item.text).trim()
          ? { ...item, disabled: false }
          : item
      )
    ) === expected || read(snippets) === expected
  )
}

const buildFieldsFromRules = (
  state: OpenTypeFeaturesState,
  snippets: RawFeatureSnippet[]
): GlyphsFeatureFields => {
  const text = generateFea(setAllActive(state)).text
  const inactiveTags = new Set(
    state.features.filter(({ isActive }) => !isActive).map(({ tag }) => tag)
  )
  const blocks = collectFeatureBlocks(text)
  const prefix = blocks
    .reduceRight((rest, { start, end }) => blankRange(rest, start, end), text)
    .replace(/^\s*#.*$/gm, '')
    .replace(/\s*\n\s*\n\s*/g, '\n')
    .trim()
  const tags = new Set(blocks.map(({ name }) => name))
  const leftOut = buildFieldsFromSnippets(
    snippets.filter(
      ({ kind, tag, disabled }) =>
        disabled && (kind !== 'feature' || !tags.has(tag ?? ''))
    )
  )
  const snippetByTag = new Map(snippets.map((item) => [item.tag, item]))
  return {
    classes: leftOut.classes,
    featurePrefixes: [
      ...(prefix ? [{ name: 'Kumiko', code: `${prefix}\n` }] : []),
      ...leftOut.featurePrefixes,
    ],
    features: [
      ...blocks.map(({ name, raw }) => ({
        ...(inactiveTags.has(name) ? { disabled: 1 } : {}),
        name,
        code: `${unwrapFeatureText(raw)}\n`,
        ...writeExtras(snippetByTag.get(name)),
      })),
      ...leftOut.features,
    ],
  }
}

// Null when the project has no features, so that callers can fall back to the
// fields of the imported file.
export const buildGlyphsFeatureFields = (
  state: OpenTypeFeaturesState | null | undefined
): GlyphsFeatureFields | null => {
  if (!state) return null
  const snippets = state.rawFeatureSnippets ?? []
  if (snippets.length > 0 && snippetsDescribe(state, snippets)) {
    return buildFieldsFromSnippets(snippets)
  }
  return snippets.length > 0 || hasExportableFeatureText(state)
    ? buildFieldsFromRules(state, snippets)
    : null
}
