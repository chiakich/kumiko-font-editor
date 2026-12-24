import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { listPoints, makePath, off, on, quad } from '@/lib/curves/testOutlines'
import {
  changePartWeight,
  factorOf,
  measurePartWeight,
} from '@/lib/components/partWeight/changePartWeight'
import { withHoles } from '@/lib/components/partWeight/holes'
import {
  findUsualWeight,
  measureSpacing,
  offerWeight,
  sampleWeight,
} from '@/lib/components/partWeight/usualWeight'

const bar = (
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
  isHole = false
): PathData => {
  const nodes = [on(xMin, yMin), on(xMax, yMin), on(xMax, yMax), on(xMin, yMax)]
  return makePath(isHole ? nodes.reverse() : nodes)
}

// 日: upright strokes of 60, level ones of 30.
const sun = () => [
  bar(100, 0, 500, 700),
  bar(160, 30, 440, 335, true),
  bar(160, 365, 440, 670, true),
]

const boxOf = (paths: PathData[]) => {
  const points = paths.flatMap(listPoints)
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]!))
  return [
    Math.min(...xs!),
    Math.min(...ys!),
    Math.max(...xs!),
    Math.max(...ys!),
  ]
}
const idsOf = (paths: PathData[]) =>
  paths.map(({ id, nodes }) => [id, nodes.map((node) => node.id)])

describe('changePartWeight', () => {
  it('changes each direction by its own and keeps the box and the nodes', () => {
    const before = sun()
    expect(measurePartWeight(before)).toEqual({
      x: 60,
      y: 30,
      has: { x: true, y: true },
    })
    const { paths, issue } = changePartWeight(before, { x: 1.5, y: 0.8 })
    expect(issue).toBeNull()
    expect(measurePartWeight(paths)).toMatchObject({ x: 90, y: 24 })
    expect(boxOf(paths)).toEqual([100, 0, 500, 700])
    expect(idsOf(paths)).toEqual(idsOf(before))
    // The middle bar stays in the middle.
    expect(listPoints(paths[1]!)[0]![1]).toBe(338)
    expect(listPoints(paths[2]!)[3]![1]).toBe(362)
  })

  it('measures narrow parts by their strokes and not by their height', () => {
    const narrow = [
      bar(0, 0, 330, 660),
      bar(138, 110, 192, 275, true),
      bar(138, 385, 192, 550, true),
    ]
    expect(measurePartWeight(narrow)).toMatchObject({ x: 138, y: 110 })
  })

  it('grows a stroke on its own about its middle', () => {
    const { paths } = changePartWeight([bar(0, 100, 600, 140)], {
      x: 1,
      y: 1.5,
    })
    expect(boxOf(paths)).toEqual([0, 90, 600, 150])
  })

  it('takes contours that were drawn the wrong way round', () => {
    const [outer, ...holes] = sun()
    // The crossing strokes of 十, one of them the other way.
    const cross = [bar(270, 0, 330, 600), bar(0, 270, 600, 330, true)]
    const { paths, issue } = changePartWeight(cross, { x: 1.5, y: 1.5 })
    expect(issue).toBeNull()
    expect(measurePartWeight(paths)).toMatchObject({ x: 90, y: 90 })
    expect(boxOf(paths)).toEqual([0, 0, 600, 600])
    const turned = [outer!, ...holes].map((path) => ({
      ...path,
      nodes: [...path.nodes].reverse(),
    }))
    const other = changePartWeight(turned, { x: 1.5, y: 1 })
    expect(measurePartWeight(other.paths)).toMatchObject({ x: 90, y: 30 })
    expect(idsOf(other.paths)).toEqual(idsOf(turned))
  })

  it('keeps TrueType curves smooth, and those without points too', () => {
    const ring = (from: number, to: number, isHole: boolean) => {
      const nodes = [off(from, from), off(to, from), off(to, to), off(from, to)]
      return makePath(isHole ? nodes.reverse() : nodes)
    }
    const { paths, issue } = changePartWeight(
      [ring(0, 600, false), ring(60, 540, true)],
      { x: 1.4, y: 1.4 }
    )
    expect(issue).toBeNull()
    expect(boxOf(paths)).toEqual([0, 0, 600, 600])
    expect(paths[1]!.nodes.every(({ kind }) => kind === 'offcurve')).toBe(true)
    const hole = boxOf([paths[1]!])
    expect(hole[0]!).toBeGreaterThan(80)
    expect(hole[0]!).toBeLessThan(88)

    const bent = makePath([
      on(0, 0),
      on(500, 0),
      off(560, 0),
      quad(560, 60),
      on(560, 500),
      on(500, 500),
      on(500, 60),
      on(0, 60),
    ])
    const thinner = changePartWeight([bent], { x: 0.5, y: 0.5 })
    expect(thinner.issue).toBeNull()
    expect(measurePartWeight(thinner.paths)).toMatchObject({ x: 30, y: 30 })
    const [, , corner] = listPoints(thinner.paths[0]!)
    expect(corner).toEqual([560, 0])
  })

  it('refuses a weight that fills the counters or breaks the strokes', () => {
    expect(changePartWeight(sun(), { x: 1, y: 12 }).issue).toBe('noRoom')
    expect(changePartWeight(sun(), { x: 4, y: 1 }).issue).toBe('noRoom')
  })

  it('lets a direction without strokes follow the other one', () => {
    const weight = { x: 60, y: 50, has: { x: true, y: false } }
    expect(factorOf(weight, { x: 90 })).toEqual({ x: 1.5, y: 1.5 })
    const both = { ...weight, has: { x: true, y: true } }
    expect(factorOf(both, { x: 90 })).toEqual({ x: 1.5, y: 1 })
  })
})

it('takes the holes along, but nothing that lies in them or crosses', () => {
  const [outer, hole, island, islandHole, crossing] = [
    bar(0, 0, 600, 600),
    bar(50, 50, 550, 550, true),
    bar(200, 200, 400, 400),
    bar(250, 250, 350, 350, true),
    bar(-50, 20, 650, 40, true),
  ]
  const paths = [outer!, hole!, island!, islandHole!, crossing!]
  const pick = (path: PathData) =>
    [...withHoles(paths, new Set([path.id]))].map((id) =>
      paths.findIndex((one) => one.id === id)
    )
  expect(pick(outer!)).toEqual([0, 1])
  expect(pick(islandHole!)).toEqual([2, 3])
  expect(pick(crossing!)).toEqual([4])
})

describe('the weight of the font', () => {
  // As many level strokes as wanted, thinner the more there are.
  const ladder = (rungs: number) => {
    const size = 200 / rungs
    return Array.from({ length: rungs }, (_, index) => {
      const at = (600 / (rungs - 1)) * index
      return bar(0, at - size / 2, 600, at + size / 2)
    }).concat(bar(300 - size / 2, 0, 300 + size / 2, 600))
  }

  it('comes from characters as dense, however heavy the part is', () => {
    const samples = [3, 4, 5, 6, 7, 8].flatMap((rungs) =>
      Array.from({ length: 8 }, () => sampleWeight(ladder(rungs))!)
    )
    const spacing = measureSpacing(ladder(8))!
    expect(findUsualWeight(samples, spacing)!.y).toBeCloseTo(25, 0)
    expect(findUsualWeight(samples, measureSpacing(ladder(3))!)!.y).toBeCloseTo(
      67,
      0
    )
    expect(findUsualWeight(samples.slice(0, 3), spacing)).toBeNull()
  })

  it('is not offered when it is close or far off', () => {
    const weight = { x: 60, y: 40, has: { x: true, y: true } }
    expect(offerWeight(weight, { x: 62, y: 39 })).toEqual({ kind: 'close' })
    expect(offerWeight(weight, { x: 80.4, y: 40 })).toEqual({
      kind: 'change',
      target: { x: 80, y: 40 },
    })
    expect(offerWeight(weight, { x: 68, y: 40 })?.kind).toBe('change')
    expect(offerWeight(weight, { x: 68, y: 40 }, 0.15)?.kind).toBe('close')
    expect(offerWeight(weight, { x: 200, y: 40 })).toBeNull()
  })
})
