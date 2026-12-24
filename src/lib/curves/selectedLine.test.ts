import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { findSelectedLine } from '@/lib/curves/selectedLine'

const path = (closed: boolean, kinds: string): PathData => ({
  id: 'p',
  closed,
  nodes: [...kinds].map((kind, index) => ({
    id: String(index),
    x: index * 10,
    y: index * index,
    ...(kind === 'o'
      ? { kind: 'offcurve' as const }
      : { kind: 'oncurve' as const, segmentType: 'line' as const }),
  })),
})
const find = (target: PathData, ...ids: number[]) => {
  const line = findSelectedLine(
    [target],
    ids.map((id) => `p:${id}`)
  )
  return line && `${line.startNodeId}-${line.endNodeId}`
}

it('finds the line between two neighbours, also over the start', () => {
  expect(find(path(true, 'llll'), 1, 2)).toBe('1-2')
  expect(find(path(true, 'llll'), 2, 1)).toBe('1-2')
  expect(find(path(true, 'llll'), 0, 3)).toBe('3-0')
  expect(find(path(false, 'llll'), 0, 3)).toBeNull()
  expect(find(path(true, 'llll'), 0, 2)).toBeNull()
  expect(find(path(true, 'llll'), 0, 1, 2)).toBeNull()
  expect(find(path(true, 'loll'), 0, 2)).toBeNull()
  expect(find(path(true, 'loll'), 0, 1)).toBeNull()
})
