import { canonicalJson } from '@/lib/git/derivedPlistMerge'
import type { GlyphLayerData } from '@/domain'
import type {
  PersonalData,
  PersonalValues,
} from '@/lib/personal/personalFolder'

const EMPTY: PersonalData = { font: {}, glyphs: {}, backups: {} }

const isSame = (left: unknown, right: unknown) =>
  canonicalJson(left) === canonicalJson(right)

const keysOf = (...items: object[]) => [
  ...new Set(items.flatMap((item) => Object.keys(item))),
]

// Field by field: mine where I changed it, theirs everywhere else.
const mergeFields = <T>(
  mine: Record<string, T | undefined>,
  theirs: Record<string, T | undefined>,
  base: Record<string, T | undefined>,
  onLost: (field: string) => void
): Record<string, T> => {
  const merged: Record<string, T> = {}
  for (const field of keysOf(theirs, mine)) {
    const isMine =
      field in base
        ? !isSame(mine[field], base[field])
        : mine[field] !== undefined
    const value = isMine ? mine[field] : theirs[field]
    if (
      isMine &&
      theirs[field] !== undefined &&
      !isSame(theirs[field], mine[field]) &&
      !isSame(theirs[field], base[field])
    ) {
      onLost(field)
    }
    if (value !== undefined) merged[field] = value
  }
  return merged
}

export interface MergedPersonal {
  merged: PersonalData
  // What was in theirs and is not in the result: to be put somewhere safe.
  lost: PersonalData
}

const byId = (layers: GlyphLayerData[] = []) =>
  Object.fromEntries(layers.map((layer) => [layer.id, layer]))

// Without a base, whatever both sides have is mine, and nothing counts as
// removed.
export const mergePersonal = (
  mine: PersonalData,
  theirs: PersonalData,
  base: PersonalData = EMPTY
): MergedPersonal => {
  const lost: PersonalData = { font: {}, glyphs: {}, backups: {} }
  const font = mergeFields(mine.font, theirs.font, base.font, (field) => {
    lost.font[field] = theirs.font[field]
  })
  const glyphs: Record<string, PersonalValues> = {}
  for (const name of keysOf(theirs.glyphs, mine.glyphs)) {
    const other = theirs.glyphs[name] ?? {}
    const values = mergeFields(
      mine.glyphs[name] ?? {},
      other,
      base.glyphs[name] ?? {},
      (field) => {
        lost.glyphs[name] = { ...lost.glyphs[name], [field]: other[field] }
      }
    )
    if (Object.keys(values).length > 0) glyphs[name] = values
  }
  const backups: Record<string, GlyphLayerData[]> = {}
  for (const name of keysOf(theirs.backups, mine.backups)) {
    const other = byId(theirs.backups[name])
    const layers = Object.values(
      mergeFields(
        byId(mine.backups[name]),
        other,
        byId(base.backups[name]),
        (id) => {
          lost.backups[name] = [...(lost.backups[name] ?? []), other[id]!]
        }
      )
    )
    if (layers.length > 0) backups[name] = layers
  }
  return { merged: { font, glyphs, backups }, lost }
}
