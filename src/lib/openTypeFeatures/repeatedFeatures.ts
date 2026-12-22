import { splitGlyphList } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type {
  FeatureRecord,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

// Writes features out with everything they point at, so two can be compared
// whatever their classes and lookups are called.
const makeDescriber = (state: OpenTypeFeaturesState) => {
  const classByName = new Map([
    ...state.glyphClasses.map(({ name, glyphs }) => [name, glyphs] as const),
    ...state.markClasses.map(
      ({ name, marks }) => [name, marks.map(({ glyph }) => glyph)] as const
    ),
  ])
  const expand = (glyphs: string[], inside: string[] = []): string[] =>
    glyphs.flatMap((glyph) => {
      if (glyph.startsWith('[')) {
        return expand(splitGlyphList(glyph.slice(1, -1)), inside)
      }
      const nested = inside.includes(glyph) ? null : classByName.get(glyph)
      return nested ? expand(nested, [...inside, glyph]) : [glyph]
    })
  const contentById = new Map<string, unknown>([
    ...state.glyphClasses.map(
      ({ id, glyphs }) => [id, expand(glyphs)] as const
    ),
    ...state.markClasses.map(({ id, marks }) => [id, marks] as const),
    ...state.lookups.map(
      (lookup) =>
        [
          lookup.id,
          [
            lookup.lookupFlag,
            lookup.markAttachmentClassId,
            lookup.markFilteringSetClassId,
            lookup.rules,
          ],
        ] as const
    ),
  ])
  const markClassIds = new Set(state.markClasses.map(({ id }) => id))
  const describe = (value: unknown) =>
    JSON.stringify(value, (key, item: unknown) => {
      if (key === 'id' || key === 'origin') return undefined
      if (key === 'meta') {
        return (item as { startsSubtable?: boolean } | undefined)
          ?.startsSubtable
      }
      // Anchors are keyed by the id of their mark class.
      if (
        item &&
        !Array.isArray(item) &&
        Object.keys(item).some((name) => markClassIds.has(name))
      ) {
        return Object.entries(item)
      }
      if (typeof item !== 'string') return item
      return (
        contentById.get(item) ?? (item.startsWith('[') ? expand([item]) : item)
      )
    })
  const rulesById = new Map(
    state.lookups.map(({ id, rules, ...lookup }) => [
      id,
      rules.map((rule) =>
        describe([
          lookup.lookupFlag,
          lookup.markAttachmentClassId,
          lookup.markFilteringSetClassId,
          rule,
        ])
      ),
    ])
  )
  return (features: FeatureRecord[]) => {
    const byPlace = new Map<string, string[]>()
    for (const { entries } of features) {
      for (const { script, language, lookupIds } of entries) {
        const place = `${script} ${language}`
        byPlace.set(place, [
          ...(byPlace.get(place) ?? []),
          ...lookupIds.flatMap((id) => rulesById.get(id) ?? []),
        ])
      }
    }
    return JSON.stringify([
      [...byPlace].sort(([left], [right]) => (left < right ? -1 : 1)),
      features.map(({ featureParams }) => describe(featureParams ?? null)),
    ])
  }
}

// Tags that both the project and the text added to it have.
export const listRepeatedFeatures = (
  project: OpenTypeFeaturesState,
  merged: OpenTypeFeaturesState
): Array<{ tag: string; isSame: boolean }> => {
  const projectFeatureIds = new Set(project.features.map(({ id }) => id))
  const projectTags = new Set(project.features.map(({ tag }) => tag))
  const tags = new Set(
    merged.features
      .filter(
        ({ id, tag }) => !projectFeatureIds.has(id) && projectTags.has(tag)
      )
      .map(({ tag }) => tag)
  )
  if (tags.size === 0) return []
  const describe = makeDescriber(merged)
  return [...tags].map((tag) => {
    const features = merged.features.filter((feature) => feature.tag === tag)
    const isOwn = ({ id }: FeatureRecord) => projectFeatureIds.has(id)
    return {
      tag,
      isSame:
        describe(features.filter(isOwn)) ===
        describe(features.filter((feature) => !isOwn(feature))),
    }
  })
}

const listLookupIds = (features: FeatureRecord[]) =>
  features.flatMap(({ entries }) =>
    entries.flatMap(({ lookupIds }) => lookupIds)
  )

export const withoutFeatures = (
  state: OpenTypeFeaturesState,
  tags: ReadonlySet<string>
): OpenTypeFeaturesState => {
  if (tags.size === 0) return state
  const features = state.features.filter(({ tag }) => !tags.has(tag))
  const remaining = new Set([
    ...listLookupIds(features),
    ...state.lookups.flatMap(({ rules }) =>
      rules.flatMap((rule) =>
        'input' in rule
          ? rule.input.flatMap((input) => input.lookupIds ?? [])
          : []
      )
    ),
  ])
  const dropped = new Set(
    listLookupIds(state.features.filter(({ tag }) => tags.has(tag))).filter(
      (id) => !remaining.has(id)
    )
  )
  return {
    ...state,
    features,
    lookups: state.lookups.filter(({ id }) => !dropped.has(id)),
    rawFeatureSnippets: state.rawFeatureSnippets?.filter(
      ({ tag }) => !tag || !tags.has(tag)
    ),
  }
}

const listUsedMarkClasses = (state: OpenTypeFeaturesState) => {
  const words = new Set(
    JSON.stringify([state.lookups, state.glyphClasses]).split(/[^@\w.-]+/)
  )
  return state.markClasses.filter(
    ({ id, name }) => words.has(id) || words.has(name)
  )
}

// Glyphs of a mark class lose their width, even when no rule uses it anymore.
export const withoutLeftoverMarkClasses = (
  state: OpenTypeFeaturesState,
  all: OpenTypeFeaturesState
): OpenTypeFeaturesState => {
  const used = new Set(listUsedMarkClasses(state).map(({ id }) => id))
  const leftover = new Set(
    listUsedMarkClasses(all)
      .map(({ id }) => id)
      .filter((id) => !used.has(id))
  )
  return leftover.size === 0
    ? state
    : {
        ...state,
        markClasses: state.markClasses.filter(({ id }) => !leftover.has(id)),
      }
}
