import { expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import { on } from '@/lib/curves/testOutlines'
import {
  canBeHabit,
  findFaultHabits,
  type FaultHabit,
} from '@/lib/qualityCheck/faultHabits'
import {
  faultDismissalKey,
  withoutDismissedFaults,
  withoutHabits,
} from '@/lib/qualityCheck/glyphFaults'
import {
  listOutlineFaults,
  type OutlineFaultKind,
} from '@/lib/qualityCheck/outlineFaults'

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

const speck = path('b', [on(0, 0), on(1, 1)])

it('leaves out only what many glyphs have', () => {
  const nearly = path('a', [on(0, 0), on(600, 1), on(600, 60), on(0, 60)])
  expect(withoutHabits(find(nearly), ['nearLevel'])).toEqual([])
  expect(withoutHabits(find(speck), ['scrap'])).toHaveLength(1)
  expect(find(nearly, speck).filter(canBeHabit)).toMatchObject([
    { kind: 'nearLevel' },
  ])
})

const fontOf = (count: number, faulty: number): OutlineFaultKind[][] =>
  Array.from({ length: count }, (_, index) =>
    index < faulty ? ['doubledPoint'] : []
  )

it('takes what many glyphs have for a habit', () => {
  expect(findFaultHabits(fontOf(300, 45))).toEqual([
    { kind: 'doubledPoint', count: 45, glyphCount: 300 },
  ])
  expect(findFaultHabits(fontOf(2000, 60))).toEqual([])
  // One batch of new glyphs is no habit, nor is a font of a few.
  expect(findFaultHabits(fontOf(300, 29))).toEqual([])
  expect(findFaultHabits(fontOf(199, 100))).toEqual([])
})

it('keeps a habit until clearly fewer glyphs have it', () => {
  const before = findFaultHabits(fontOf(1000, 31))
  expect(before).toHaveLength(1)
  const isKept = (count: number, faulty: number) =>
    findFaultHabits(fontOf(count, faulty), before).length === 1
  expect([isKept(1000, 21), isKept(1000, 20)]).toEqual([true, false])
  expect([isKept(160, 20), isKept(149, 20)]).toEqual([true, false])
})

it.each([20, 25, 28, 30, 31, 32, 33, 42, 50])(
  'changes its mind once at most while good glyphs are added, from %i of 1000',
  (faulty) => {
    let habits: FaultHabit[] = []
    let changes = 0
    for (let count = 1000; count <= 3000; count += 1) {
      const next = findFaultHabits(fontOf(count, faulty), habits)
      if (count > 1000 && next.length !== habits.length) changes += 1
      habits = next
    }
    expect(changes).toBeLessThanOrEqual(1)
  }
)
