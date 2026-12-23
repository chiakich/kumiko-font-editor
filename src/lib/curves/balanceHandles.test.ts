import { describe, expect, it } from 'vitest'
import {
  deviationBetween,
  pointAt,
  tracePoints,
  type Point,
} from '@/lib/curves/bezier'
import { balanceContour, balanceCurve } from '@/lib/curves/balanceHandles'
import { readContour, writeContour } from '@/lib/curves/contour'
import { curve, listPoints, makePath, off, on } from '@/lib/curves/testOutlines'

const toPoints = (points: number[][]) =>
  points.map(([x, y]): Point => ({ x: x!, y: y! }))

const areaOf = (points: Point[]) => {
  const line = Array.from({ length: 201 }, (_, i) => pointAt(points, i / 200))
  return line.reduce((sum, { x, y }, i) => {
    const next = line[(i + 1) % line.length]!
    return sum + (x * next.y - next.x * y) / 2
  }, 0)
}

describe('balanceCurve', () => {
  it('makes both handles equally strong and keeps the area', () => {
    const before = toPoints([
      [0, 0],
      [0, 150],
      [150, 200],
      [200, 200],
    ])
    const after = balanceCurve(before)!
    expect(after[1]!.x).toBe(0)
    expect(after[2]!.y).toBe(200)
    expect(after[1]!.y).toBe(200 - after[2]!.x)
    const change = Math.abs(areaOf(after) - areaOf(before))
    expect(change / Math.abs(areaOf(before))).toBeLessThan(0.01)
  })

  it('refuses S curves and parallel handles', () => {
    expect(
      balanceCurve(
        toPoints([
          [0, 0],
          [0, 100],
          [200, 100],
          [200, 200],
        ])
      )
    ).toBeNull()
    expect(
      balanceCurve(
        toPoints([
          [0, 0],
          [100, 50],
          [100, 250],
          [200, 200],
        ])
      )
    ).toBeNull()
  })
})

describe('balanceCurve with handles that nearly meet nowhere', () => {
  it('leaves a handle that points at the other end', () => {
    const curves = [
      [
        [624, 643],
        [636, 644],
        [639, 644],
        [648, 645],
      ],
      [
        [0, 0],
        [300, 0],
        [200, 20],
        [200, 100],
      ],
    ]
    for (const points of curves) {
      expect(balanceCurve(toPoints(points))).toBeNull()
    }
  })

  it('stays near the curve, whatever the handles are', () => {
    const values = [2, 9, 40, 90, 130]
    for (const a of values) {
      for (const b of values) {
        for (const lean of [-60, 0, 60]) {
          const before = toPoints([
            [0, 0],
            [0, a],
            [100 - b, 100 + lean],
            [100, 100],
          ])
          const after = balanceCurve(before)
          if (!after) continue
          const change = deviationBetween(
            tracePoints(before, 40),
            tracePoints(after, 40)
          )
          expect(change).toBeLessThanOrEqual(8)
        }
      }
    }
  })
})

describe('balanceContour', () => {
  const path = makePath([
    on(0, 0),
    off(0, 150),
    off(150, 200),
    curve(200, 200),
    off(350, 200),
    off(400, 150),
    curve(400, 0),
  ])

  it('changes only the given segments and nothing the second time', () => {
    const { contour, count } = balanceContour(
      readContour(path)!,
      (n) => n === 0
    )
    expect(count).toBe(1)
    const result = writeContour(contour)
    expect(listPoints(result).slice(3)).toEqual(listPoints(path).slice(3))
    expect(balanceContour(readContour(result)!, (n) => n === 0).count).toBe(0)
  })

  it('keeps the kinds of points, whatever they say', () => {
    const reversed = makePath([
      on(0, 0),
      off(0, 150),
      off(150, 200),
      on(200, 200),
    ])
    const { contour } = balanceContour(readContour(reversed)!, () => true)
    const { nodes } = writeContour(contour)
    expect(nodes[1]).not.toMatchObject({ y: 150 })
    expect(nodes[3]).toMatchObject({ segmentType: 'line' })
  })

  it('has nothing left to do after one run, for any curve', () => {
    let seed = 5
    const random = (size: number) => {
      seed = (seed * 16807) % 2147483647
      return Math.round((seed / 2147483647) * size)
    }
    for (let round = 0; round < 400; round += 1) {
      const path = makePath(
        [
          on(0, 0),
          off(random(60), 40 + random(120)),
          off(40 + random(140), 230 + random(60)),
          curve(300, 300),
        ],
        false
      )
      const once = balanceContour(readContour(path)!, () => true)
      expect(balanceContour(once.contour, () => true).count).toBe(0)
    }
  })

  it('leaves handles that would move by less than whole units can tell', () => {
    const path = makePath([
      on(0, 0),
      off(0, 112),
      off(91, 200),
      curve(200, 200),
    ])
    const { count, contour } = balanceContour(readContour(path)!, () => true)
    expect(count).toBe(0)
    expect(listPoints(writeContour(contour))).toEqual(listPoints(path))
  })
})
