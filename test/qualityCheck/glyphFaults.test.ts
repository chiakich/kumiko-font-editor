import { expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import { on } from '@/lib/curves/testOutlines'
import { findFaultHabits } from '@/lib/qualityCheck/faultHabits'
import {
  faultDismissalKey,
  withoutDismissedFaults,
  withoutHabits,
} from '@/lib/qualityCheck/glyphFaults'
import { listOutlineFaults } from '@/lib/qualityCheck/outlineFaults'

const path = (id: string, nodes: PathNode[], closed = true): PathData => ({
  id,
  closed,
  nodes: nodes.map((node, index) => ({ ...node, id: `n${index}` })),
})
const box = (x0: number, y0: number, x1: number, y1: number) => [
  on(x0, y0),
  on(x1, y0),
  on(x1, y1),
  on(x0, y1),
]
const find = (...paths: PathData[]) => listOutlineFaults(paths, [], 1000)
const leftAfter = (dismissed: PathData[], now: PathData[]) => {
  const known = Object.fromEntries(
    find(...dismissed).map((fault) => [faultDismissalKey(fault), 1])
  )
  return withoutDismissedFaults(find(...now), known)
}

it('does not take a copy that hides ink for a harmless one', () => {
  const bar = box(0, 0, 300, 60)
  const paths = [path('a', bar), path('b', bar)]
  expect(leftAfter(paths, paths)).toEqual([])
  expect(
    leftAfter(paths, [path('a', bar), path('b', bar.toReversed())])
  ).toHaveLength(1)
})

it('dismisses one place, not all that look like it', () => {
  const outer = path('outer', box(0, 0, 900, 900))
  const near = path('a', box(100, 100, 200, 200))
  const far = path('b', box(600, 600, 700, 700))
  expect(leftAfter([outer, near], [outer, near, far])).toMatchObject([
    { pathId: 'b' },
  ])
})

const NEARLY = [path('a', [on(0, 0), on(600, 1), on(600, 60), on(0, 60)])]
const GOOD = [path('a', box(0, 0, 600, 60))]
const OPEN = [path('a', [on(0, 0), on(600, 0), on(600, 400)], false)]
const fontOf = (count: number, share: number, bad: PathData[]) =>
  Array.from({ length: count }, (_, index) => ({
    paths: index % 101 < share ? bad : GOOD,
  }))

it('keeps quiet about what much of a font has', () => {
  expect(findFaultHabits(fontOf(2000, 10, NEARLY), 1000)).toEqual(['nearLevel'])
  expect(findFaultHabits(fontOf(2000, 1, NEARLY), 1000)).toEqual([])
  // Too few to tell a habit from the slips of one person.
  expect(findFaultHabits(fontOf(100, 50, NEARLY), 1000)).toEqual([])
  expect(findFaultHabits(fontOf(2000, 50, OPEN), 1000)).toEqual([])

  expect(withoutHabits(find(...NEARLY), ['nearLevel'])).toEqual([])
  const speck = path('b', [on(0, 0), on(1, 1)])
  expect(withoutHabits(find(speck), ['scrap'])).toHaveLength(1)
})
