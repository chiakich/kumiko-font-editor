import { expect, it } from 'vitest'
import {
  addOverviewPreviews,
  type OverviewPreviewCache,
} from '@/features/fontOverview/utils/overviewPreviewCache'

const preview = { width: 1000, viewBox: '0 0 1 1', flipY: 0, shapes: [] }
const results = (ids: string[], key = 'k') =>
  ids.map((glyphId) => ({ glyphId, cacheKey: key + glyphId, preview }))
const keysOf = (ids: string[], key = 'k') =>
  new Map(ids.map((id) => [id, key + id]))

it('keeps no more previews than outlines while scrolling through a font', () => {
  let cache: OverviewPreviewCache = {}
  for (let start = 0; start < 20_000; start += 100) {
    const ids = Array.from({ length: 200 }, (_, index) => `g${start + index}`)
    cache = addOverviewPreviews(cache, results(ids), keysOf(ids))
    expect(ids.every((id) => cache[id])).toBe(true)
  }
  expect(Object.keys(cache)).toHaveLength(480)
})

it('keeps what is wanted now, and then what came last', () => {
  const wanted = keysOf(['a', 'd', 'e'])
  let cache = addOverviewPreviews(
    {},
    results(['a', 'b', 'c']),
    keysOf(['a', 'b', 'c'])
  )
  cache = addOverviewPreviews(cache, results(['b']), keysOf(['b']))
  cache = addOverviewPreviews(cache, results(['d', 'e']), wanted, 4)
  expect(Object.keys(cache).sort()).toEqual(['a', 'b', 'd', 'e'])
  cache = addOverviewPreviews(cache, results(['d']), wanted, 1)
  expect(Object.keys(cache).sort()).toEqual(['a', 'd', 'e'])
})

it('drops a glyph that has no preview any more, and ignores late results', () => {
  const cache = addOverviewPreviews({}, results(['a']), keysOf(['a']))
  const late = addOverviewPreviews(cache, results(['a'], 'old'), keysOf(['a']))
  expect(late).toBe(cache)
  const gone = [{ glyphId: 'a', cacheKey: 'ka', preview: null }]
  expect(addOverviewPreviews(cache, gone, keysOf(['a']))).toEqual({})
  expect(addOverviewPreviews({}, gone, keysOf(['a']))).toEqual({})
})
