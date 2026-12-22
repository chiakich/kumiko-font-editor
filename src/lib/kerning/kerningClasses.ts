import type { KerningGroup, KerningPair } from '@/domain'
import type { GlyphSelector } from '@/lib/openTypeFeatures/types'

interface KerningClass {
  name: string
  glyphs: string[]
}

interface KerningRule<Side> {
  left: Side
  right: Side
  value: number
}

const getKey = (
  selector: GlyphSelector,
  groupByRef: ReadonlyMap<string, KerningGroup>
) =>
  selector.kind === 'glyph'
    ? `g:${selector.glyph}`
    : `c:${groupByRef.get(selector.classId)?.id}`

// Glyphs that all pairs treat the same share a class, so no two classes overlap.
const splitClasses = (
  selectors: GlyphSelector[],
  groupByRef: ReadonlyMap<string, KerningGroup>
) => {
  const keysByGlyph = new Map<string, string[]>()
  const names = new Map<string, string>()
  for (const selector of selectors) {
    const key = getKey(selector, groupByRef)
    if (names.has(key)) continue
    const group =
      selector.kind === 'class' ? groupByRef.get(selector.classId) : undefined
    names.set(key, group?.name ?? (selector as { glyph: string }).glyph)
    for (const glyph of new Set(
      group?.glyphs ?? [(selector as { glyph: string }).glyph]
    )) {
      const keys = keysByGlyph.get(glyph)
      if (keys) keys.push(key)
      else keysByGlyph.set(glyph, [key])
    }
  }
  const classByKeys = new Map<string, KerningClass>()
  const classesByKey = new Map<string, KerningClass[]>()
  for (const [glyph, keys] of keysByGlyph) {
    const signature = keys.join(' ')
    const known = classByKeys.get(signature)
    if (known) {
      known.glyphs.push(glyph)
      continue
    }
    const kerningClass = { name: names.get(keys[0])!, glyphs: [glyph] }
    classByKeys.set(signature, kerningClass)
    for (const key of keys) {
      classesByKey.set(key, [...(classesByKey.get(key) ?? []), kerningClass])
    }
  }
  return classesByKey
}

// UFO lookup order: a glyph goes before its group, on the left first.
const getRank = ({ left, right }: KerningPair) =>
  (left.kind === 'class' ? 2 : 0) + (right.kind === 'class' ? 1 : 0)

// OpenType takes the value of the first table with the left glyph, even when
// that is 0, so all the pairs with a group have to fit in one table.
export const createKerningClasses = (
  pairs: readonly KerningPair[],
  groupByRef: ReadonlyMap<string, KerningGroup>
) => {
  const glyphRules = new Map<string, KerningRule<string>>()
  const groupPairs: KerningPair[] = []
  for (const pair of pairs) {
    const { left, right, value } = pair
    if (left.kind === 'class' || right.kind === 'class') {
      groupPairs.push(pair)
      continue
    }
    const key = `${left.glyph} ${right.glyph}`
    if (!glyphRules.has(key)) {
      glyphRules.set(key, { left: left.glyph, right: right.glyph, value })
    }
  }

  const leftClasses = splitClasses(
    groupPairs.map(({ left }) => left),
    groupByRef
  )
  const rightClasses = splitClasses(
    groupPairs.map(({ right }) => right),
    groupByRef
  )
  const taken = new Map<KerningClass, Set<KerningClass>>()
  const classRules: KerningRule<KerningClass>[] = []
  for (const { left, right, value } of groupPairs.toSorted(
    (a, b) => getRank(a) - getRank(b)
  )) {
    for (const leftClass of leftClasses.get(getKey(left, groupByRef)) ?? []) {
      const takenRight = taken.get(leftClass) ?? new Set()
      taken.set(leftClass, takenRight)
      for (const rightClass of rightClasses.get(getKey(right, groupByRef)) ??
        []) {
        if (takenRight.has(rightClass)) continue
        takenRight.add(rightClass)
        classRules.push({ left: leftClass, right: rightClass, value })
      }
    }
  }
  return { glyphRules: [...glyphRules.values()], classRules }
}
