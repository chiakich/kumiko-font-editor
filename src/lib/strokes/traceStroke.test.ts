import { describe, expect, it } from 'vitest'
import { pointAt, type Curve, type Point } from '@/lib/curves/bezier'
import { straightenPoint, traceStroke } from '@/lib/strokes/traceStroke'

// A hand that shakes, the same way every time.
const shake = (points: Point[], by: number) =>
  points.map(({ x, y }, index) => ({
    x: x + Math.sin(index * 2.3) * by,
    y: y + Math.cos(index * 1.7) * by,
  }))

const along = (curve: Curve, count = 60) =>
  Array.from({ length: count + 1 }, (_, index) => pointAt(curve, index / count))

const lineTo = (from: Point, to: Point, count = 30) =>
  along([from, to] as unknown as Curve, count)

const pointsOf = (line: ReturnType<typeof traceStroke>) =>
  line!.filter(({ kind }) => kind === 'oncurve')

describe('traceStroke', () => {
  it('makes a nearly level line level', () => {
    const line = traceStroke(
      shake(lineTo({ x: 100, y: 400 }, { x: 900, y: 420 }), 1.5),
      4
    )
    expect(line).toHaveLength(2)
    expect(line![1]!.y).toBe(line![0]!.y)
  })

  it('leaves a slanted line slanted', () => {
    const line = traceStroke(lineTo({ x: 0, y: 0 }, { x: 300, y: 400 }), 4)
    expect(line).toEqual([
      { kind: 'oncurve', x: 0, y: 0 },
      { kind: 'oncurve', x: 300, y: 400 },
    ])
  })

  it('turns a curve into two points and their handles', () => {
    const line = traceStroke(
      shake(
        along([
          { x: 520, y: 820 },
          { x: 500, y: 420 },
          { x: 330, y: 150 },
          { x: 90, y: 10 },
        ]),
        2
      ),
      4
    )
    expect(line!.map(({ kind }) => kind)).toEqual([
      'oncurve',
      'offcurve',
      'offcurve',
      'oncurve',
    ])
  })

  it('keeps the corner of a bent stroke and both of its directions', () => {
    const line = traceStroke(
      shake(
        [
          ...lineTo({ x: 100, y: 700 }, { x: 800, y: 710 }),
          ...lineTo({ x: 800, y: 710 }, { x: 790, y: 50 }),
        ],
        1.5
      ),
      4
    )
    const points = pointsOf(line)
    expect(points).toHaveLength(3)
    expect(points[1]!.y).toBe(points[0]!.y)
    expect(points[2]!.x).toBe(points[1]!.x)
    expect(Math.abs(points[1]!.x - 800)).toBeLessThan(12)
  })

  it('uses a smooth point where one curve is not enough', () => {
    const line = traceStroke(
      Array.from({ length: 120 }, (_, index) => ({
        x: index * 8,
        y: 200 * Math.sin((index / 119) * Math.PI * 3),
      })),
      4
    )
    const points = pointsOf(line)
    expect(points.length).toBeGreaterThan(2)
    expect(points.length).toBeLessThan(8)
    expect(points.slice(1, -1).every(({ smooth }) => smooth)).toBe(true)
  })

  it('makes nothing of a press that hardly moved', () => {
    expect(traceStroke([{ x: 5, y: 5 }], 4)).toBeNull()
    expect(
      traceStroke(
        [
          { x: 5, y: 5 },
          { x: 8, y: 6 },
        ],
        4
      )
    ).toBeNull()
  })
})

it('lines a point up only when it is nearly level or upright', () => {
  const from = { x: 0, y: 0 }
  expect(straightenPoint({ x: 100, y: 5 }, from)).toEqual({ x: 100, y: 0 })
  expect(straightenPoint({ x: -5, y: 100 }, from)).toEqual({ x: 0, y: 100 })
  expect(straightenPoint({ x: 100, y: 30 }, from)).toEqual({ x: 100, y: 30 })
})
