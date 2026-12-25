import type { GlyphData } from '@/domain'
import { getCodePoint } from '@/lib/glyph/glyphCategories'

// A finished character leaves the list, but keeps its place in the walk.
export const extendWalk = (walk: string[], list: string[]) => {
  const known = new Set(walk)
  if (list.every((id) => known.has(id))) return walk
  const followers = new Map<string | null, string[]>()
  let last: string | null = null
  for (const id of list) {
    if (known.has(id)) last = id
    else followers.set(last, [...(followers.get(last) ?? []), id])
  }
  return [
    ...(followers.get(null) ?? []),
    ...walk.flatMap((id) => [id, ...(followers.get(id) ?? [])]),
  ]
}

// Behind the current one, and then what was skipped before it.
export const findNext = (
  walk: string[],
  glyphId: string | null,
  glyphs: Record<string, GlyphData>,
  isTodo: (glyph: GlyphData) => boolean
) => {
  const isNext = (id: string) => {
    const glyph = glyphs[id]
    return id !== glyphId && glyph !== undefined && isTodo(glyph)
  }
  let index = glyphId ? walk.indexOf(glyphId) : -1
  if (index < 0) {
    const current = glyphId ? glyphs[glyphId] : undefined
    const codePoint = (current && getCodePoint(current)) ?? -1
    const behind = walk.findIndex((id) => {
      const glyph = glyphs[id]
      return glyph && (getCodePoint(glyph) ?? Infinity) > codePoint
    })
    index = (behind < 0 ? walk.length : behind) - 1
  }
  for (let at = index + 1; at < walk.length; at += 1) {
    if (isNext(walk[at]!)) return walk[at]!
  }
  return walk.slice(0, index + 1).find(isNext) ?? null
}
