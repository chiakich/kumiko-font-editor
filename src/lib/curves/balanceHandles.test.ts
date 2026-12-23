import { describe, expect, it } from 'vitest'
import { pointAt, type Point } from '@/lib/curves/bezier'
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
})
