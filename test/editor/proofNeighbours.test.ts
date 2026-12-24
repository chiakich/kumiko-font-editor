import { expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import {
  buildNeighbourPool,
  canChangeNeighbours,
  pickNeighbours,
  replaceMissing,
  replaceNeighbour,
} from '@/features/editor/proof/proofNeighbours'

const make = (
  character: string,
  extra: Partial<GlyphData> = {}
): GlyphData => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16)],
  hasDrawableContent: true,
  ...extra,
})
const makeAll = (text: string) =>
  Object.fromEntries(Array.from(text).map((char) => [char, make(char)]))
const part = (char: string) => ({
  char,
  box: { x1: 0, y1: 0, x2: 1, y2: 1 },
  variant: null,
})
const none = () => new Map<string, number>()
const pool = (
  character: string,
  glyphs: Record<string, GlyphData>,
  compositions: Parameters<typeof buildNeighbourPool>[2] = null,
  densities: () => ReadonlyMap<string, number> = none
) => buildNeighbourPool(glyphs[character]!, glyphs, compositions, densities)

it('takes only finished glyphs, and never the glyph itself', () => {
  const glyphs = {
    ...makeAll('語天地玄黃'),
    空: make('空', { hasDrawableContent: false }),
    稿: make('稿', { customData: { 'com.kumiko.needsReview': {} } }),
    議: make('議', {
      comments: [{ id: 'c', text: 'x', x: 0, y: 0, masterId: 'm' }],
    }),
    好: make('好', {
      comments: [{ id: 'c', text: 'x', x: 0, y: 0, masterId: 'm', done: true }],
    }),
    亻: make('亻'),
    '，': make('，'),
    a: make('a'),
  }
  expect(pool('語', glyphs).other.toSorted()).toEqual(
    Array.from('天地好玄黃').toSorted()
  )
})

it('finds glyphs that share a part, but not one that nearly all have', () => {
  const compositions = new Map([
    ['語', ['言', '吾', '一'].map(part)],
    ['詩', ['言', '寺'].map(part)],
    ['丁', ['一', '亅'].map(part)],
    ['囈', ['口', '語'].map(part)],
  ])
  const glyphs = makeAll('語詩丁囈言天')
  expect(pool('語', glyphs, compositions).part.toSorted()).toEqual(
    Array.from('詩囈言').toSorted()
  )
})

it('orders glyphs by how alike other fonts draw their density', () => {
  const densities = new Map([
    ['語', 50],
    ['一', 5],
    ['龜', 90],
    ['設', 48],
    ['個', 55],
  ])
  expect(
    pool('語', makeAll('語一龜設個'), null, () => densities).density
  ).toEqual(['設', '個', '龜', '一'])
})

it('keeps to the script, and gives punctuation characters around it', () => {
  const glyphs = makeAll('abcdeあいう天地玄黃，')
  expect(pool('a', glyphs).other.toSorted()).toEqual(['b', 'c', 'd', 'e'])
  expect(pool('あ', glyphs).other.length).toBeGreaterThan(2)
  expect(pool('，', glyphs).other.toSorted()).toEqual(
    Array.from('天地玄黃').toSorted()
  )
})

it('shows every glyph once before one comes back', () => {
  const text = Array.from({ length: 20 }, (_, index) =>
    String.fromCodePoint(0x4e10 + index)
  ).join('')
  const all = pool('語', { ...makeAll(text), 語: make('語') })
  let current = pickNeighbours(all)
  expect(new Set(current.shown).size).toBe(8)
  expect(pickNeighbours(all).shown).toEqual(current.shown)

  const seen = new Set(current.shown)
  const next = pickNeighbours(all, current.used)
  next.shown.forEach((id) => {
    expect(seen.has(id)).toBe(false)
    seen.add(id)
  })
  current = next
  for (let count = seen.size; count < all.other.length; count += 1) {
    const { shown } = current
    current = replaceNeighbour(all, current, 3)
    expect(seen.has(current.shown[3]!)).toBe(false)
    seen.add(current.shown[3]!)
    expect(current.shown.filter((_, slot) => slot !== 3)).toEqual(
      shown.filter((_, slot) => slot !== 3)
    )
  }
  current = replaceNeighbour(all, current, 3)
  expect(new Set(current.shown).size).toBe(8)
})

it('repeats the few that a new font has, and does without any', () => {
  const few = pool('語', makeAll('語天地玄'))
  const { shown } = pickNeighbours(few)
  expect(shown).toHaveLength(8)
  expect(new Set(shown).size).toBe(3)
  expect(canChangeNeighbours(few, shown)).toBe(false)
  expect(pickNeighbours(pool('語', makeAll('語'))).shown).toEqual([])
})

it('forgets glyphs that are gone, and keeps the others in place', () => {
  const glyphs = makeAll('語天地玄黃宇宙洪荒日')
  const all = pool('語', glyphs)
  const picked = { pool: all, ...pickNeighbours(all) }
  expect(replaceMissing(picked, glyphs)).toBe(picked)

  const gone = picked.shown[4]!
  delete glyphs[gone]
  const next = replaceMissing(picked, glyphs)
  expect(next.shown.toSpliced(4, 1)).toEqual(picked.shown.toSpliced(4, 1))
  expect(new Set(next.shown).size).toBe(8)
  expect(canChangeNeighbours(next.pool, next.shown)).toBe(false)

  const last = next.shown[0]!
  const left = replaceMissing(next, { [last]: glyphs[last] })
  expect(left.shown).toEqual(Array(8).fill(last))
  expect(replaceMissing(left, {}).shown).toEqual([])
})
