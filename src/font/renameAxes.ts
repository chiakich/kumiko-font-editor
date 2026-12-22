import type { FontAxis } from '@/domain'

// From the old name of an axis to its new one.
export type RenamedAxes = Record<string, string>
type NamedAxis = Pick<FontAxis, 'name' | 'tag'>

export const renameAxisKeys = <T>(
  byName: Record<string, T>,
  renamed: RenamedAxes
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(byName).map(([name, value]) => [
      Object.hasOwn(renamed, name) ? renamed[name] : name,
      value,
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
  match((a, b) => a.name === b.name && a.tag === b.tag)
  match((a, b) => a.tag === b.tag)
  match((a, b) => a.name === b.name)
  if (before.length === after.length && pairs.size === before.length - 1) {
    match(() => true)
  }
  return Object.fromEntries(
    [...pairs].flatMap(([{ name: old }, { name }]) =>
      old === name ? [] : [[old, name]]
    )
  )
}
