import type {
  FeatureRecord,
  GlyphSelector,
  LookupRecord,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

const listPlaces = (features: FeatureRecord[]) =>
  features.flatMap(({ tag, entries }) =>
    entries.flatMap((entry) =>
      entry.lookupIds.map((lookupId) => ({
        lookupId,
        place: `${tag} ${entry.script} ${entry.language}`,
      }))
    )
  )

const isSharing = (left: Set<string>, right: Set<string>) => {
  const [small, large] = left.size < right.size ? [left, right] : [right, left]
  for (const glyph of small) if (large.has(glyph)) return true
  return false
}

export interface RepeatedFeature {
  tag: string
  isSame: boolean
}

// Features of the added text that move glyphs the project already moves in the
// same place. Every lookup that matches is applied, so both cannot stay.
export const listRepeatedFeatures = (
  project: OpenTypeFeaturesState,
  merged: OpenTypeFeaturesState
): RepeatedFeature[] => {
  const projectFeatureIds = new Set(project.features.map(({ id }) => id))
  const lookupById = new Map(merged.lookups.map((item) => [item.id, item]))
  const classByName = new Map(
    merged.glyphClasses.map(({ name, glyphs }) => [name, glyphs])
  )
  const expand = (glyphs: string[], inside: string[] = []): string[] =>
    glyphs.flatMap((glyph) => {
      const nested = inside.includes(glyph) ? null : classByName.get(glyph)
      return nested ? expand(nested, [...inside, glyph]) : [glyph]
    })
  const classById = new Map(
    merged.glyphClasses.map(({ id, glyphs }) => [id, new Set(expand(glyphs))])
  )
  const glyphsOf = (selector: GlyphSelector) =>
    selector.kind === 'glyph'
      ? new Set([selector.glyph])
      : (classById.get(selector.classId) ?? new Set<string>())
  const readLookup = (lookup: LookupRecord) => {
    const flags = JSON.stringify([
      lookup.lookupFlag,
      lookup.markAttachmentClassId,
      lookup.markFilteringSetClassId,
    ])
    return lookup.rules.map((rule) => {
      const isPair = rule.kind === 'pairPositioning'
      const glyphs = isPair
        ? [glyphsOf(rule.left), glyphsOf(rule.right)]
        : rule.kind === 'singlePositioning'
          ? [glyphsOf(rule.target)]
          : []
      return {
        glyphs,
        text: JSON.stringify([
          flags,
          glyphs.map((set) => [...set].sort()),
          { ...rule, id: undefined, meta: undefined },
          rule.meta?.startsSubtable,
        ]),
      }
    })
  }
  const cache = new Map<string, ReturnType<typeof readLookup>>()
  const readFeatures = (features: FeatureRecord[]) =>
    listPlaces(features).flatMap(({ lookupId, place }) => {
      const lookup = lookupById.get(lookupId)
      if (!lookup) return []
      const rules = cache.get(lookupId) ?? readLookup(lookup)
      cache.set(lookupId, rules)
      return rules.map((rule) => ({ ...rule, place }))
    })

  const tags = new Set(
    merged.features
      .filter(({ id }) => !projectFeatureIds.has(id))
      .map(({ tag }) => tag)
  )
  return [...tags].flatMap((tag) => {
    const features = merged.features.filter((feature) => feature.tag === tag)
    // Not the project's own features: a new language may have joined them.
    const known = readFeatures(
      features.filter(({ id }) => projectFeatureIds.has(id))
    )
    const added = readFeatures(
      features.filter(({ id }) => !projectFeatureIds.has(id))
    )
    const knownByFirstGlyph = new Map<string, Set<string>[]>()
    for (const { place, glyphs } of known) {
      for (const glyph of glyphs[0] ?? []) {
        const key = `${place} ${glyphs.length} ${glyph}`
        const list = knownByFirstGlyph.get(key)
        if (list) list.push(glyphs[1])
        else knownByFirstGlyph.set(key, [glyphs[1]])
      }
    }
    const isRepeated = added.some(({ place, glyphs }) =>
      [...(glyphs[0] ?? [])].some((glyph) =>
        knownByFirstGlyph
          .get(`${place} ${glyphs.length} ${glyph}`)
          ?.some((second) => !second || isSharing(second, glyphs[1]))
      )
    )
    if (!isRepeated) return []
    const describe = (rules: typeof known) =>
      JSON.stringify(
        [...new Set(rules.map(({ place, text }) => `${place} ${text}`))].sort()
      )
    return [{ tag, isSame: describe(known) === describe(added) }]
  })
}

export const withoutFeatures = (
  state: OpenTypeFeaturesState,
  tags: ReadonlySet<string>
): OpenTypeFeaturesState => {
  if (tags.size === 0) return state
  const features = state.features.filter(({ tag }) => !tags.has(tag))
  const remaining = new Set([
    ...listPlaces(features).map(({ lookupId }) => lookupId),
    ...state.lookups.flatMap(({ rules }) =>
      rules.flatMap((rule) =>
        'input' in rule
          ? rule.input.flatMap((input) => input.lookupIds ?? [])
          : []
      )
    ),
  ])
  const dropped = new Set(
    listPlaces(state.features.filter(({ tag }) => tags.has(tag)))
      .map(({ lookupId }) => lookupId)
      .filter((id) => !remaining.has(id))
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
