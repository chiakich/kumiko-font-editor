import type { GlyphData, GlyphLayerData } from '@/domain'
import {
  getGlyphMasterLayerForSource,
  getOrderedGlyphLayers,
} from '@/font/designspaceLocation'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import type { DesignspaceRule } from '@/lib/fontFormats/designspace'

type AxisRules = NonNullable<GlyphLayerData['bracketAxisRules']>

export interface BracketAlternate {
  glyphId: string
  name: string
  // Undefined where the master does not draw the glyph.
  layerByMasterId: Map<string, GlyphLayerData | undefined>
}

const sanitizeGlyphNamePart = (value: string) =>
  Array.from(value.trim() || 'layer', (char) =>
    char.charCodeAt(0) < 32 || /[\s<>:"/\\|?*]/.test(char) ? '_' : char
  ).join('')

const minOf = (rules: AxisRules, axis: string) => rules[axis]?.min ?? -Infinity
const maxOf = (rules: AxisRules, axis: string) => rules[axis]?.max ?? Infinity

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

const rulesOf = (layer: GlyphLayerData) => layer.bracketAxisRules!

// Designspace rules in the order of layers, where the last one that applies
// wins: narrow ones last, and of those for the same place the first one last.
export const sortRulesAsLayers = <T>(
  items: T[],
  getRules: (item: T) => AxisRules
): T[] => {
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
const listRegions = (layers: GlyphLayerData[]) => {
  const byKey = new Map(
    layers.map((layer) => [rulesKey(rulesOf(layer)), rulesOf(layer)])
  )
  // Overlaps are added while iterating, so theirs are found too.
  for (const rules of byKey.values()) {
    for (const other of [...byKey.values()]) {
      const overlap = intersectRules(rules, other)
      if (overlap && !byKey.has(rulesKey(overlap))) {
        byKey.set(rulesKey(overlap), overlap)
      }
    }
  }
  return sortRulesAsLayers([...byKey.values()], (rules) => rules)
}

// A master has one layer in each set.
const splitByMaster = (layers: GlyphLayerData[]) => {
  const sets: GlyphLayerData[][] = []
  for (const layer of layers) {
    const isNew = (sets.at(-1) ?? [layer]).some(
      ({ associatedMasterId }) =>
        associatedMasterId === layer.associatedMasterId
    )
    if (isNew) sets.push([])
    sets.at(-1)!.push(layer)
  }
  return sets
}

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

// The glyphs that stand for the bracket layers in a font, drawn as the editor
// shows them: the last layer of a master that applies, else its normal layer.
export const listBracketAlternates = (
  glyph: GlyphData,
  masterIds: string[]
): { alternates: BracketAlternate[]; rules: DesignspaceRule[] } => {
  const bracketLayers = getBracketLayers(glyph)
  const alternates: BracketAlternate[] = []

  // One for each master, or the fallback for all where they cannot be mixed.
  const draw = (applied: GlyphLayerData[], fallback: GlyphLayerData) => {
    const brackets = masterIds.map((masterId) =>
      applied.findLast((layer) => layer.associatedMasterId === masterId)
    )
    const mixed = masterIds.map(
      (masterId, index) =>
        brackets[index] ??
        getGlyphMasterLayerForSource(glyph, masterId) ??
        undefined
    )
    return brackets.some(Boolean) &&
      checkGlyphInterpolationCompatibility(mixed).compatible
      ? mixed
      : masterIds.map(() => fallback)
  }

  const addAlternate = (
    label: string,
    drawn: (GlyphLayerData | undefined)[]
  ) => {
    const name = `${glyph.id}.bracket.${sanitizeGlyphNamePart(label)}`
    alternates.push({
      glyphId: glyph.id,
      name,
      layerByMasterId: new Map(masterIds.map((id, i) => [id, drawn[i]])),
    })
    return name
  }

  const shown: { region: AxisRules; name: string }[] = []
  const rules = listRegions(bracketLayers).flatMap((region) => {
    const makeRule = (label: string, from: string[], name: string) => ({
      name: `${glyph.id}.${label}`,
      conditions: toConditions(region),
      substitutions: from.map((id) => ({ name: id, with: name })),
    })
    const applied = bracketLayers.filter((layer) =>
      containsRules(rulesOf(layer), region)
    )
    const own = applied.filter(
      (layer) => rulesKey(rulesOf(layer)) === rulesKey(region)
    )
    const drawn = draw(applied, own[0] ?? applied.at(-1)!)
    const label =
      own.find((layer) => drawn.includes(layer))?.id ??
      applied.map(({ id }) => id).join('.')
    const name = addAlternate(label, drawn)
    // Compilers do not keep the order of rules, so one for a wider place may
    // already have replaced the glyph.
    const replaced = [
      glyph.id,
      ...shown
        .filter((outer) => containsRules(outer.region, region))
        .map((outer) => outer.name),
    ]
    shown.push({ region, name })

    // Never shown, as the first rule for a place wins, but kept in the files.
    const hidden = splitByMaster(own.filter((layer) => !drawn.includes(layer)))
      .reverse()
      .map((layers) => {
        const { id } = layers[0]!
        const hiddenName = addAlternate(id, draw(layers, layers[0]!))
        return makeRule(id, [glyph.id], hiddenName)
      })
    return [makeRule(label, replaced, name), ...hidden]
  })
  return { alternates, rules }
}
