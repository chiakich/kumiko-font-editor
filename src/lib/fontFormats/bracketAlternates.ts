import type { FontAxis, GlyphData, GlyphLayerData } from '@/domain'
import {
  getGlyphMasterLayerForSource,
  getOrderedGlyphLayers,
} from '@/font/designspaceLocation'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import type { DesignspaceRule } from '@/lib/fontFormats/designspace'
import { hashString } from '@/lib/hash'

type AxisRules = NonNullable<GlyphLayerData['bracketAxisRules']>

export interface BracketAlternate {
  glyphId: string
  name: string
  // Undefined where the master does not draw the glyph.
  layerByMasterId: Map<string, GlyphLayerData | undefined>
  // A rule puts another one in its place, for every glyph that uses it.
  isReplaced?: boolean
}

const MAX_GLYPH_NAME_LENGTH = 63

// Feature code takes no other names. The hash keeps changed ones apart.
export const toGlyphName = (value: string) => {
  const cleaned = value.replace(/[^A-Za-z0-9_.-]/g, '_')
  const name = /^[A-Za-z_]/.test(cleaned) ? cleaned : `_${cleaned}`
  return name === value && name.length <= MAX_GLYPH_NAME_LENGTH
    ? name
    : `${name.slice(0, MAX_GLYPH_NAME_LENGTH - 9)}.${hashString(value)}`
}

const ufoSourceOf = (layer: GlyphLayerData) =>
  layer.sourceData?.ufo as { glyphName?: string } | undefined

export const readSubstituteName = (layer: GlyphLayerData) =>
  ufoSourceOf(layer)?.glyphName

// Older versions read one layer for each rule, so other masters may have a
// drawing of their own that the project does not know.
export const isIncompleteBracketLayer = (layer: GlyphLayerData) =>
  layer.type === 'bracket' &&
  Boolean(ufoSourceOf(layer)) &&
  !readSubstituteName(layer)

const bracketPrefix = (glyphId: string) => `${glyphId}.bracket.`

export const defaultSubstituteName = (glyphId: string, layerId: string) =>
  toGlyphName(`${bracketPrefix(glyphId)}${layerId}`)

const minOf = (rules: AxisRules, axis: string) => rules[axis]?.min ?? -Infinity
const maxOf = (rules: AxisRules, axis: string) => rules[axis]?.max ?? Infinity

// Axes run in user units, while rules use those of the design.
const designValue = (axis: FontAxis, value: number) =>
  axis.mapping?.length
    ? axis.mapping.find(([user]) => user === value)?.[1]
    : value

// Without the limits that the axis has anyway.
const clampRules = (rules: AxisRules, axes: FontAxis[]): AxisRules =>
  Object.fromEntries(
    Object.entries(rules).flatMap(([name, { min, max }]) => {
      const axis = axes.find((item) => item.name === name)
      const start = axis && designValue(axis, axis.minValue)
      const end = axis && designValue(axis, axis.maxValue)
      const hasMin = min !== undefined && !(start !== undefined && min <= start)
      const hasMax = max !== undefined && !(end !== undefined && max >= end)
      return hasMin || hasMax
        ? [
            [
              name,
              { ...(hasMin ? { min } : {}), ...(hasMax ? { max } : {}) },
            ] as const,
          ]
        : []
    })
  )

const rulesKey = (rules: AxisRules) =>
  JSON.stringify(
    Object.keys(rules)
      .sort()
      .map((axis) => [axis, `${minOf(rules, axis)}`, `${maxOf(rules, axis)}`])
  )

const containsRules = (outer: AxisRules, inner: AxisRules) =>
  Object.keys(outer).every(
    (axis) =>
      minOf(outer, axis) <= minOf(inner, axis) &&
      maxOf(outer, axis) >= maxOf(inner, axis)
  )

const intersectRules = (a: AxisRules, b: AxisRules): AxisRules | null => {
  const result: AxisRules = { ...a }
  for (const axis of Object.keys(b)) {
    const min = Math.max(minOf(a, axis), minOf(b, axis))
    const max = Math.min(maxOf(a, axis), maxOf(b, axis))
    if (min >= max) return null
    result[axis] = {
      ...(Number.isFinite(min) ? { min } : {}),
      ...(Number.isFinite(max) ? { max } : {}),
    }
  }
  return result
}

const getBracketLayers = (glyph: GlyphData) =>
  getOrderedGlyphLayers(glyph).filter(
    (layer) =>
      layer.type === 'bracket' &&
      Object.keys(layer.bracketAxisRules ?? {}).length > 0
  )

// Designspace rules in the order of layers, where the last one that applies
// wins: narrow ones last, and of those for the same place the first one last.
export const sortRulesAsLayers = <T>(
  items: T[],
  getItemRules: (item: T) => AxisRules,
  axes: FontAxis[]
): T[] => {
  const clamped = new Map(
    items.map((item) => [item, clampRules(getItemRules(item), axes)])
  )
  const getRules = (item: T) => clamped.get(item)!
  const keys = items.map((item) => rulesKey(getRules(item)))
  return items
    .map((item, index) => ({
      item,
      index,
      firstIndex: keys.indexOf(keys[index]!),
      depth: items.filter((other) =>
        containsRules(getRules(other), getRules(item))
      ).length,
    }))
    .sort(
      (a, b) =>
        a.depth - b.depth || a.firstIndex - b.firstIndex || b.index - a.index
    )
    .map(({ item }) => item)
}

// Every place where another set of layers applies, wider ones first.
const listRegions = (allRules: AxisRules[]) => {
  const byKey = new Map(allRules.map((rules) => [rulesKey(rules), rules]))
  // Overlaps are added while iterating, so theirs are found too.
  for (const rules of byKey.values()) {
    for (const other of [...byKey.values()]) {
      const overlap = intersectRules(rules, other)
      if (overlap && !byKey.has(rulesKey(overlap))) {
        byKey.set(rulesKey(overlap), overlap)
      }
    }
  }
  return sortRulesAsLayers([...byKey.values()], (rules) => rules, [])
}

// A master has one layer in each set, and a set has one name.
const splitIntoSets = (
  layers: GlyphLayerData[],
  getSubstituteName: typeof readSubstituteName
) => {
  const sets: GlyphLayerData[][] = []
  for (const layer of layers) {
    const set = sets.find(
      (items) =>
        getSubstituteName(items[0]!) === getSubstituteName(layer) &&
        items.every(
          ({ associatedMasterId }) =>
            associatedMasterId !== layer.associatedMasterId
        )
    )
    if (set) {
      set.push(layer)
    } else {
      sets.push([layer])
    }
  }
  return sets
}

export const toAxisRules = (
  conditions: DesignspaceRule['conditions']
): AxisRules =>
  Object.fromEntries(
    Object.entries(conditions).map(([axis, { minimum, maximum }]) => [
      axis,
      {
        ...(minimum !== undefined ? { min: minimum } : {}),
        ...(maximum !== undefined ? { max: maximum } : {}),
      },
    ])
  )

const toConditions = (rules: AxisRules): DesignspaceRule['conditions'] =>
  Object.fromEntries(
    Object.entries(rules).map(([axis, { min, max }]) => [
      axis,
      {
        ...(min !== undefined ? { minimum: min } : {}),
        ...(max !== undefined ? { maximum: max } : {}),
      },
    ])
  )

const isSameDrawing = (
  a: GlyphLayerData | undefined,
  b: GlyphLayerData | undefined
) => {
  const toText = (layer: GlyphLayerData | undefined) =>
    JSON.stringify(
      layer && [
        layer.metrics.width,
        layer.paths,
        layer.componentRefs,
        layer.anchors,
      ],
      (key, value) => (key === 'id' ? undefined : value)
    )
  return a === b || toText(a) === toText(b)
}

// The glyphs that stand for the bracket layers in a font, drawn as the editor
// shows them: the last layer of a master that applies, else its normal layer.
export const listBracketAlternates = (
  glyph: GlyphData,
  masterIds: string[],
  options: {
    axes: FontAxis[]
    isGlyph?: (name: string) => boolean
    // By name, as a copied glyph brings the names of the original along.
    usedAlternates?: Map<string, BracketAlternate>
    getSubstituteName?: typeof readSubstituteName
    // Masters have to match in a font, while files keep what was drawn.
    isBuild?: boolean
  }
): { alternates: BracketAlternate[]; rules: DesignspaceRule[] } => {
  const {
    axes,
    isGlyph,
    usedAlternates = new Map(),
    getSubstituteName = readSubstituteName,
    isBuild,
  } = options
  const stored = getBracketLayers(glyph)
  const isIncomplete = stored.some(isIncompleteBracketLayer)
  // Older versions stored them in the order of the rules.
  const bracketLayers = isIncomplete
    ? sortRulesAsLayers(stored, (layer) => layer.bracketAxisRules!, axes)
    : stored
  const rulesByLayer = new Map(
    bracketLayers.map((layer) => [
      layer,
      clampRules(layer.bracketAxisRules!, axes),
    ])
  )
  const alternates: BracketAlternate[] = []

  const lastOf = (applied: GlyphLayerData[], masterId: string) =>
    applied.findLast((layer) => layer.associatedMasterId === masterId)

  // The fallback stands in where a master has nothing that fits.
  const draw = (applied: GlyphLayerData[], fallback: GlyphLayerData) => {
    const brackets = masterIds.map((masterId) => lastOf(applied, masterId))
    const mixed = masterIds.map(
      (masterId, index) =>
        brackets[index] ??
        (isIncomplete
          ? fallback
          : (getGlyphMasterLayerForSource(glyph, masterId) ?? undefined))
    )
    if (
      brackets.some(Boolean) &&
      checkGlyphInterpolationCompatibility(mixed).compatible
    ) {
      return mixed
    }
    return brackets.map((layer) => (isBuild ? fallback : (layer ?? fallback)))
  }

  const addAlternate = (
    preferredName: string,
    drawn: (GlyphLayerData | undefined)[],
    isReplaced: boolean
  ) => {
    let name = preferredName
    for (let counter = 2; ; counter += 1) {
      const known = usedAlternates.get(name)
      if (!known && !isGlyph?.(name)) {
        const alternate = {
          glyphId: glyph.id,
          name,
          layerByMasterId: new Map(masterIds.map((id, i) => [id, drawn[i]])),
          isReplaced,
        }
        alternates.push(alternate)
        usedAlternates.set(name, alternate)
        return name
      }
      if (
        known &&
        (known.glyphId === glyph.id || !(known.isReplaced || isReplaced)) &&
        masterIds.every((id, index) =>
          isSameDrawing(known.layerByMasterId.get(id), drawn[index])
        )
      ) {
        known.isReplaced ||= isReplaced
        return name
      }
      name = toGlyphName(`${preferredName}.${counter}`)
    }
  }

  const prefix = bracketPrefix(glyph.id)
  const getName = (layer: GlyphLayerData) => {
    const name = getSubstituteName(layer)
    return name
      ? isBuild
        ? toGlyphName(name)
        : name
      : defaultSubstituteName(glyph.id, layer.id)
  }
  const getLabel = (layer: GlyphLayerData) => {
    const name = getSubstituteName(layer)
    return name?.startsWith(prefix) ? name.slice(prefix.length) : layer.id
  }

  const shown: { region: AxisRules; name: string }[] = []
  const regions = listRegions([...rulesByLayer.values()])
  const rules = regions.flatMap((region) => {
    const makeRule = (
      label: string,
      conditions: AxisRules,
      from: Iterable<string>,
      name: string
    ) => ({
      name: `${glyph.id}.${label}`,
      conditions: toConditions(conditions),
      substitutions: [...from].map((id) => ({ name: id, with: name })),
    })
    const applied = bracketLayers.filter((layer) =>
      containsRules(rulesByLayer.get(layer)!, region)
    )
    const own = applied.filter(
      (layer) => rulesKey(rulesByLayer.get(layer)!) === rulesKey(region)
    )
    const used = masterIds.map((masterId) => lastOf(applied, masterId))
    const main = own.find((layer) => used.includes(layer))
    const drawn = draw(applied, main ?? applied.at(-1)!)
    const label = main
      ? getLabel(main)
      : [...new Set(applied.map(getLabel))].join('.')
    const name = addAlternate(
      main ? getName(main) : toGlyphName(`${prefix}${label}`),
      drawn,
      regions.some((inner) => inner !== region && containsRules(region, inner))
    )
    // Compilers do not keep the order of rules, so one for a wider place may
    // already have replaced the glyph.
    const replaced = new Set([
      glyph.id,
      ...shown
        .filter(
          (outer) => outer.name !== name && containsRules(outer.region, region)
        )
        .map((outer) => outer.name),
    ])
    shown.push({ region, name })

    // Never shown, as the first rule for a place wins, but kept in the files.
    const hidden = splitIntoSets(
      own.filter((layer) => !used.includes(layer)),
      getSubstituteName
    )
      .reverse()
      .map((layers) => {
        const [first] = layers
        return makeRule(
          getLabel(first!),
          first!.bracketAxisRules!,
          [glyph.id],
          addAlternate(getName(first!), draw(layers, first!), false)
        )
      })
    return [
      makeRule(label, main?.bracketAxisRules ?? region, replaced, name),
      ...hidden,
    ]
  })
  return { alternates, rules }
}

// What rules do, however they are written.
export const describeSubstitutions = (
  rules: DesignspaceRule[],
  axes: FontAxis[]
) =>
  rules
    .flatMap(({ conditions, substitutions }) => {
      const key = rulesKey(clampRules(toAxisRules(conditions), axes))
      return substitutions.map((item) =>
        JSON.stringify([key, item.name, item.with])
      )
    })
    .sort()
    .join('\n')
