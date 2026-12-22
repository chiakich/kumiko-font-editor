import type { FontAxes, GlyphLayerData } from '@/domain'

// From the old name of an axis to its new one.
export type RenamedAxes = Record<string, string>

export interface NamedAxis {
  name: string
  tag: string
  /** Lowest, default and highest value */
  range?: number[]
}

export const describeAxes = (axes: FontAxes | undefined): NamedAxis[] =>
  (axes?.axes ?? []).map(({ name, tag, minValue, defaultValue, maxValue }) => ({
    name,
    tag,
    range: [minValue, defaultValue, maxValue],
  }))

export const renameAxisKeys = <T>(
  byName: Record<string, T>,
  renamed: RenamedAxes
): Record<string, T> => {
  const taken = new Set(
    Object.keys(byName).flatMap((name) =>
      Object.hasOwn(renamed, name) ? [renamed[name]] : []
    )
  )
  return Object.fromEntries(
    Object.entries(byName).flatMap(([name, value]) =>
      Object.hasOwn(renamed, name)
        ? [[renamed[name], value]]
        : // What a removed axis left behind must not replace a real value.
          taken.has(name)
          ? []
          : [[name, value]]
    )
  )
}

type LayerPlace = Pick<GlyphLayerData, 'braceLocation' | 'bracketAxisRules'>

export const renameLayerAxes = <T extends LayerPlace>(
  layers: Record<string, T>,
  renamed: RenamedAxes
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(layers).map(([id, layer]) => [
      id,
      {
        ...layer,
        ...(layer.braceLocation && {
          braceLocation: renameAxisKeys(layer.braceLocation, renamed),
        }),
        ...(layer.bracketAxisRules && {
          bracketAxisRules: renameAxisKeys(layer.bracketAxisRules, renamed),
        }),
      },
    ])
  )

// For names that were written before the axes were renamed.
export const findRenamedAxes = (
  before: NamedAxis[],
  after: NamedAxis[]
): RenamedAxes => {
  const pairs = new Map<NamedAxis, NamedAxis>()
  const match = (isSame: (a: NamedAxis, b: NamedAxis) => boolean) => {
    const taken = new Set(pairs.values())
    for (const axis of before.filter((item) => !pairs.has(item))) {
      const found = after.filter(
        (item) => !taken.has(item) && isSame(axis, item)
      )
      if (found.length === 1) {
        pairs.set(axis, found[0])
        taken.add(found[0])
      }
    }
  }
  const hasSameRange = (a: NamedAxis, b: NamedAxis) =>
    a.range !== undefined && a.range.join() === b.range?.join()
  match((a, b) => a.name === b.name && a.tag === b.tag)
  match((a, b) => a.tag === b.tag && hasSameRange(a, b))
  match((a, b) => a.name === b.name && hasSameRange(a, b))
  match((a, b) => a.tag === b.tag)
  match((a, b) => a.name === b.name)
  // Another axis in its place is not the same axis renamed.
  if (before.length === after.length && pairs.size === before.length - 1) {
    match(hasSameRange)
  }
  return Object.fromEntries(
    [...pairs].flatMap(([{ name: old }, { name }]) =>
      old === name ? [] : [[old, name]]
    )
  )
}
