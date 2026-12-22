import type {
  FeatureRecord,
  GlyphSelector,
  LookupRecord,
  OpenTypeFeaturesState,
  PairPositioningRule,
  Rule,
  SinglePositioningRule,
} from '@/lib/openTypeFeatures/types'

type AdjustmentRule = PairPositioningRule | SinglePositioningRule

interface Adjustment {
  rule: AdjustmentRule
  lookupId: string
  glyphs: Set<string>[]
  hasClass: boolean
  selectors: string
  value: string
}

const isAdjustment = (rule: Rule): rule is AdjustmentRule =>
  rule.kind === 'pairPositioning' || rule.kind === 'singlePositioning'

const listPlaces = (features: FeatureRecord[]) =>
  features.flatMap(({ tag, entries }) =>
    entries.flatMap((entry) =>
      entry.lookupIds.map((lookupId) => ({
        entryId: entry.id,
        lookupId,
        place: `${tag} ${entry.script} ${entry.language}`,
      }))
    )
  )

const makeAdjustmentReader = (state: OpenTypeFeaturesState) => {
  const classById = new Map(
    state.glyphClasses.map(({ id, glyphs }) => [id, new Set(glyphs)])
  )
  const glyphsOf = (selector: GlyphSelector) =>
    selector.kind === 'glyph'
      ? new Set([selector.glyph])
      : (classById.get(selector.classId) ?? new Set<string>())
  const cache = new Map<string, Adjustment[]>()
  return (lookup: LookupRecord) => {
    const cached = cache.get(lookup.id)
    if (cached) return cached
    const list = lookup.rules.filter(isAdjustment).map((rule) => {
      const isPair = rule.kind === 'pairPositioning'
      const selectors = isPair ? [rule.left, rule.right] : [rule.target]
      const glyphs = selectors.map(glyphsOf)
      return {
        rule,
        lookupId: lookup.id,
        glyphs,
        hasClass: selectors.some(({ kind }) => kind === 'class'),
        selectors: glyphs.map((set) => [...set].sort().join(' ')).join('|'),
        value: JSON.stringify(
          isPair ? [rule.firstValue, rule.secondValue] : rule.value
        ),
      }
    })
    cache.set(lookup.id, list)
    return list
  }
}

const isSharing = (left: Set<string>, right: Set<string>) => {
  const [small, large] = left.size < right.size ? [left, right] : [right, left]
  for (const glyph of small) if (large.has(glyph)) return true
  return false
}

// Every lookup that matches is applied, so a pair that is both in the project
// and in the added text would be moved twice. One side has to win.
export const dropRepeatedPositioning = (
  project: OpenTypeFeaturesState,
  merged: OpenTypeFeaturesState,
  prefersAdded: boolean
): { state: OpenTypeFeaturesState; hasRepeats: boolean } => {
  const projectIds = new Set(project.lookups.map(({ id }) => id))
  const projectFeatureIds = new Set(project.features.map(({ id }) => id))
  const lookupById = new Map(merged.lookups.map((item) => [item.id, item]))
  const readAdjustments = makeAdjustmentReader(merged)
  const keyOf = (place: string, lookup: LookupRecord, glyph: string) =>
    JSON.stringify([
      place,
      lookup.lookupFlag,
      lookup.markAttachmentClassId,
      lookup.markFilteringSetClassId,
      lookup.lookupType,
      glyph,
    ])
  // Contextual rules call the whole lookup.
  const called = new Set(
    merged.lookups.flatMap(({ rules }) =>
      rules.flatMap((rule) =>
        'input' in rule
          ? rule.input.flatMap((input) => input.lookupIds ?? [])
          : []
      )
    )
  )

  const knownByFirstGlyph = new Map<string, Adjustment[]>()
  // Not the project's own features: a new language may have joined them.
  for (const { lookupId, place } of listPlaces(
    merged.features.filter(
      ({ id, isActive }) => projectFeatureIds.has(id) && isActive
    )
  )) {
    const lookup = lookupById.get(lookupId)
    if (!lookup || called.has(lookupId)) continue
    for (const known of readAdjustments(lookup)) {
      for (const glyph of known.glyphs[0]) {
        const key = keyOf(place, lookup, glyph)
        const list = knownByFirstGlyph.get(key)
        if (list) list.push(known)
        else knownByFirstGlyph.set(key, [known])
      }
    }
  }

  let hasRepeats = false
  const matches: Array<{
    entryId: string
    added: Adjustment
    known: Adjustment[]
  }> = []
  for (const { entryId, lookupId, place } of listPlaces(
    merged.features.filter(({ id }) => !projectFeatureIds.has(id))
  )) {
    const lookup = lookupById.get(lookupId)
    if (!lookup) continue
    if (projectIds.has(lookupId)) {
      hasRepeats ||= readAdjustments(lookup).length > 0
      continue
    }
    if (called.has(lookupId)) continue
    for (const added of readAdjustments(lookup)) {
      const known = new Set<Adjustment>()
      for (const glyph of added.glyphs[0]) {
        for (const item of knownByFirstGlyph.get(keyOf(place, lookup, glyph)) ??
          []) {
          if (
            !known.has(item) &&
            (added.glyphs.length === 1 ||
              isSharing(added.glyphs[1], item.glyphs[1]))
          ) {
            known.add(item)
          }
        }
      }
      matches.push({ entryId, added, known: [...known] })
    }
  }
  if (matches.every(({ known }) => known.length === 0)) {
    return { state: merged, hasRepeats }
  }

  const addedWins =
    prefersAdded &&
    !matches.every(({ added, known }) =>
      known.some(
        (item) =>
          item.selectors === added.selectors && item.value === added.value
      )
    )
  const droppedKnown = new Set<string>()
  const movedTo = new Map<string, Map<string, Rule>>()
  const leaves = new Set<string>()
  for (const { entryId, added, known } of matches) {
    if (known.length === 0) continue
    const isSame = known.some((item) => item.selectors === added.selectors)
    // A single pair and a class can share a lookup, where the pair wins.
    const canShare = (item: Adjustment) =>
      added.glyphs.length === 2 && item.hasClass !== added.hasClass
    const isException = !isSame && known.every(canShare)
    if (isException && !(addedWins && added.hasClass)) {
      const { lookupId } = known[0]
      const moved = movedTo.get(lookupId) ?? new Map<string, Rule>()
      movedTo.set(lookupId, moved.set(added.rule.id, added.rule))
      leaves.add(`${entryId} ${added.rule.id}`)
    } else if (addedWins) {
      known.forEach(({ rule }) => droppedKnown.add(rule.id))
    } else {
      leaves.add(`${entryId} ${added.rule.id}`)
    }
  }

  const splitLookups = new Map<string, Map<string, LookupRecord>>()
  const entryLookupIds = (entryId: string, lookupId: string) => {
    const lookup = lookupById.get(lookupId)!
    const rules = lookup.rules.filter(
      ({ id }) => !leaves.has(`${entryId} ${id}`)
    )
    const parts = splitLookups.get(lookupId) ?? new Map<string, LookupRecord>()
    splitLookups.set(lookupId, parts)
    if (rules.length === 0) return []
    const signature = rules.map(({ id }) => id).join(' ')
    if (!parts.has(signature)) {
      const suffix = parts.size === 0 ? '' : `_part${parts.size + 1}`
      parts.set(signature, {
        ...lookup,
        id: `${lookup.id}${suffix}`,
        name: `${lookup.name}${suffix}`,
        rules: rules.map((rule) => ({ ...rule, id: `${rule.id}${suffix}` })),
      })
    }
    return [parts.get(signature)!.id]
  }
  const addedFeatures = merged.features
    .filter(({ id }) => !projectFeatureIds.has(id))
    .map((feature) => ({
      ...feature,
      entries: feature.entries.map((entry) => ({
        ...entry,
        lookupIds: entry.lookupIds.flatMap((id) =>
          projectIds.has(id) || called.has(id) || !lookupById.has(id)
            ? [id]
            : entryLookupIds(entry.id, id)
        ),
      })),
    }))
  const lookups = merged.lookups.flatMap((lookup) => {
    const parts = splitLookups.get(lookup.id)
    if (parts) return [...parts.values()]
    const moved = movedTo.get(lookup.id)
    if (!moved && !lookup.rules.some(({ id }) => droppedKnown.has(id))) {
      return [lookup]
    }
    const rules = [
      ...lookup.rules.filter(({ id }) => !droppedKnown.has(id)),
      ...(moved?.values() ?? []),
    ]
    return rules.length > 0 ? [{ ...lookup, rules }] : []
  })
  const lookupIds = new Set(lookups.map(({ id }) => id))
  return {
    state: {
      ...merged,
      lookups,
      features: [
        ...merged.features.filter(({ id }) => projectFeatureIds.has(id)),
        ...addedFeatures,
      ].flatMap((feature) => {
        if (feature.entries.length === 0) return [feature]
        const entries = feature.entries
          .map((entry) => ({
            ...entry,
            lookupIds: entry.lookupIds.filter((id) => lookupIds.has(id)),
          }))
          .filter((entry) => entry.lookupIds.length > 0)
        return entries.length > 0 ? [{ ...feature, entries }] : []
      }),
    },
    hasRepeats: true,
  }
}
