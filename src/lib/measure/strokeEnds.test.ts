import { describe, expect, it } from 'vitest'
import type { PathData, StrokeCut } from '@/domain'
import { packPaths } from '@/font/packPaths'
import { readInk } from '@/lib/measure/ink'
import { findUsualEnd, listStrokeEnds } from '@/lib/measure/strokeEnds'
import type { Stroke } from '@/lib/strokes/stroke'
import { outlineStroke } from '@/lib/strokes/strokeOutline'

type Place = [number, number]

const stroke = (
  from: Place,
  to: Place,
  cut: StrokeCut,
  kind: 'cubic' | 'quadratic' = 'cubic'
): PathData => {
  const drawn: Stroke = {
    line: [from, to].map(([x, y]) => ({ kind: 'oncurve' as const, x, y })),
    weight: { x: 80, y: 60 },
    cut,
    startWeight: 100,
    endWeight: 100,
  }
  const nodes = outlineStroke(drawn, { kind })!
  return { id: `${from}-${to}`, closed: true, nodes }
}
const shape = (points: Place[]): PathData => ({
  id: String(points),
  closed: true,
  nodes: points.map(([x, y], index) => ({
    id: String(index),
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
    x,
    y,
  })),
})
const endsOf = (paths: PathData[], unitsPerEm = 1000) =>
  listStrokeEnds(readInk([packPaths(paths)]), unitsPerEm)

describe('the ends of one character', () => {
  it.each([
    ['round', 'round', 'cubic'],
    ['round', 'round', 'quadratic'],
    ['square', 'flat', 'cubic'],
  ] as const)('of a cross with %s ends are %s (%s)', (cut, end, kind) => {
    const cross = [
      stroke([100, 400], [900, 400], cut, kind),
      stroke([500, 800], [500, 0], cut, kind),
    ]
    expect(endsOf(cross)).toEqual([end, end, end, end])
  })

  it('are read in fonts of another size', () => {
    const large = stroke([100, 400], [900, 400], 'round')
    const nodes = large.nodes.map((node) => ({
      ...node,
      x: node.x * 2,
      y: node.y * 2,
    }))
    expect(endsOf([{ ...large, nodes }], 2048)).toEqual(['round', 'round'])
  })

  it('leave out those inside another stroke, whatever they are like', () => {
    // 工: both ends of the upright stroke are covered.
    const work = [
      stroke([100, 700], [900, 700], 'square'),
      stroke([500, 700], [500, 50], 'round'),
      stroke([50, 50], [950, 50], 'square'),
    ]
    expect(endsOf(work)).toEqual(['flat', 'flat', 'flat', 'flat'])
  })

  it('leave out the corners of a box', () => {
    const outer: Place[] = [
      [100, 100],
      [900, 100],
      [900, 800],
      [100, 800],
    ]
    const inner: Place[] = [
      [180, 160],
      [180, 740],
      [820, 740],
      [820, 160],
    ]
    expect(endsOf([shape(outer), shape(inner)])).toEqual([])
  })

  it('are no flat or round ones where they are cut at an angle', () => {
    const slanted = shape([
      [100, 300],
      [700, 300],
      [730, 360],
      [70, 360],
    ])
    expect(endsOf([slanted])).toEqual(['other', 'other'])
  })
})

describe('the usual end of a font', () => {
  const many = (count: number, end: 'flat' | 'round' | 'other') =>
    Array.from({ length: count }, () => end)

  it('is what most ends are like', () => {
    expect(findUsualEnd([...many(20, 'round'), ...many(4, 'other')])).toBe(
      'round'
    )
    expect(findUsualEnd([...many(20, 'flat'), ...many(4, 'other')])).toBe(
      'flat'
    )
  })

  it('is not told from a few, nor where they differ', () => {
    expect(findUsualEnd(many(11, 'round'))).toBeNull()
    expect(
      findUsualEnd([...many(20, 'round'), ...many(20, 'other')])
    ).toBeNull()
    expect(findUsualEnd([])).toBeNull()
  })
})
