import { hashString } from '@/lib/hash'
import { serializeOpenStepValue } from '@/lib/fontFormats/openstepWriter'

type Raw = Record<string, unknown>

// What a file says that would be written in another way, by its key, with a
// mark of what would be written. As long as that stays the same nobody edited
// it, and the file gets back its own words.
export interface KeptValue {
  was?: unknown
  written: string
}
export type Kept = Record<string, KeptValue>

const isLeftOut = (value: unknown) => value === undefined || value === null

export const isSameValue = (left: unknown, right: unknown): boolean => {
  if (left === right) return true
  if (isLeftOut(left) || isLeftOut(right)) {
    return isLeftOut(left) && isLeftOut(right)
  }
  if (typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => isSameValue(item, right[index]))
    )
  }
  const [a, b] = [left as Raw, right as Raw]
  for (const key in a) if (!isSameValue(a[key], b[key])) return false
  for (const key in b) if (!(key in a) && !isLeftOut(b[key])) return false
  return true
}

export const markWritten = (value: unknown) =>
  isLeftOut(value) ? '' : hashString(serializeOpenStepValue(value))

export const keepValue = (was: unknown, written: unknown): KeptValue => ({
  ...(!isLeftOut(was) && { was }),
  written: markWritten(written),
})

// `exact` has the values before they are rounded, so that even a small edit
// counts as one.
export const listKept = (
  raw: Raw,
  written: Raw,
  exact: Raw = written,
  except: ReadonlySet<string> = new Set()
): Kept | undefined => {
  const kept: Kept = {}
  for (const key of new Set([...Object.keys(raw), ...Object.keys(written)])) {
    if (except.has(key) || isSameValue(raw[key], written[key])) continue
    kept[key] = keepValue(raw[key], exact[key])
  }
  return Object.keys(kept).length > 0 ? kept : undefined
}

export const isUnedited = (kept: KeptValue, written: unknown) =>
  kept.written === markWritten(written)

export const restoreKept = (
  written: Raw,
  kept: Kept | undefined,
  exact: Raw = written
) => {
  for (const [key, value] of Object.entries(kept ?? {})) {
    if (!isUnedited(value, exact[key])) continue
    if (value.was === undefined) delete written[key]
    else written[key] = value.was
  }
}
