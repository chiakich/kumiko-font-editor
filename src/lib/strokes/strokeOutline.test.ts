import { describe, expect, it } from 'vitest'
import type { PathNode, StrokeNode } from '@/domain'
import {
  directionOf,
  distance,
  findTurns,
  pointAt,
  turnBetween,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import type { Stroke } from '@/lib/strokes/stroke'
import { outlineStroke } from '@/lib/strokes/strokeOutline'

const on = (x: number, y: number, smooth?: boolean): StrokeNode => ({
  x,
  y,
  kind: 'oncurve',
  ...(smooth ? { smooth } : {}),
})
const off = (x: number, y: number): StrokeNode => ({ x, y, kind: 'offcurve' })

const stroke = (line: StrokeNode[], more: Partial<Stroke> = {}): Stroke => ({
  line,
  weight: { x: 70, y: 40 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
  ...more,
})

const listCurves = (nodes: PathNode[]): Curve[] => {
  const curves: Curve[] = []
  let curve: Curve = []
  for (const { x, y, kind } of [...nodes, nodes[0]!]) {
    curve.push({ x, y })
    if (kind === 'oncurve' && curve.length > 1) {
      curves.push(curve)
      curve = [curve.at(-1)!]
    }
  }
  return curves
}

const trace = (nodes: PathNode[]) =>
  listCurves(nodes).flatMap((curve) =>
    curve.length === 2
      ? [curve[0]!]
      : Array.from({ length: 24 }, (_, step) => pointAt(curve, step / 24))
  )

const countCrossings = (points: Point[]) => {
  const sideOf = (a: Point, b: Point, c: Point) =>
    Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
  let count = 0
  for (let one = 0; one < points.length; one += 1) {
    const [a, b] = [points[one]!, points[(one + 1) % points.length]!]
    for (let other = one + 2; other < points.length; other += 1) {
      if (one === 0 && other === points.length - 1) continue
      const [c, d] = [points[other]!, points[(other + 1) % points.length]!]
      if (
        sideOf(a, b, c) * sideOf(a, b, d) < 0 &&
        sideOf(c, d, a) * sideOf(c, d, b) < 0
      ) {
        count += 1
      }
    }
  }
  return count
}

const outline = (input: Stroke, kind: 'cubic' | 'quadratic' = 'cubic') =>
  outlineStroke(input, { kind })!

const places = (nodes: PathNode[]) => nodes.map(({ x, y }) => [x, y])

const curved = [on(300, 400), off(300, 200), off(200, 60), on(0, 0)]
const bowl = [
  on(50, 400),
  on(50, 150, true),
  off(50, 70),
  off(110, 20),
  on(200, 20, true),
  off(290, 20),
  off(350, 70),
  on(350, 150, true),
  on(350, 400),
]

describe('outline of a stroke', () => {
  it('gives horizontal and vertical lines their own weight', () => {
    expect(places(outline(stroke([on(0, 100), on(300, 100)])))).toEqual([
      [0, 80],
      [300, 80],
      [300, 120],
      [0, 120],
    ])
    expect(places(outline(stroke([on(100, 300), on(100, 0)])))).toEqual([
      [65, 300],
      [65, 0],
      [135, 0],
      [135, 300],
    ])
  })

  it('takes a bend to a sharp corner on both sides', () => {
    const nodes = outline(stroke([on(0, 300), on(300, 300), on(300, 0)]))
    expect(places(nodes)).toEqual([
      [0, 280],
      [265, 280],
      [265, 0],
      [335, 0],
      [335, 320],
      [0, 320],
    ])
    expect(nodes.some((node) => node.kind === 'oncurve' && node.smooth)).toBe(
      false
    )
  })

  it('cuts very sharp bends instead of drawing a long thorn', () => {
    const nodes = outline(stroke([on(0, 0), on(400, 30), on(0, 120)]))
    expect(Math.max(...nodes.map(({ x }) => x))).toBeLessThan(520)
  })

  it('needs one curve per side for a plain curve and stays within a unit', () => {
    const nodes = outline(stroke(curved, { weight: { x: 60, y: 60 } }))
    expect(nodes).toHaveLength(8)
    const line = Array.from({ length: 400 }, (_, step) =>
      pointAt(curved, step / 399)
    )
    for (const curve of listCurves(nodes).filter(({ length }) => length > 2)) {
      for (let step = 1; step < 20; step += 1) {
        const point = pointAt(curve, step / 20)
        const away = Math.min(...line.map((place) => distance(place, point)))
        expect(Math.abs(away - 30)).toBeLessThan(1.5)
      }
    }
  })

  it.each([
    ['cubic', 100],
    ['cubic', 30],
    ['quadratic', 100],
  ] as const)(
    'has points at the extremes and even sides (%s, %i)',
    (kind, endWeight) => {
      const nodes = outline(stroke(bowl, { endWeight }), kind)
      for (const curve of listCurves(nodes)) {
        const box = curve.filter((_, i) => i === 0 || i === curve.length - 1)
        for (const axis of ['x', 'y'] as const) {
          if (curve.length === 4 && kind === 'cubic') {
            const values = box.map((point) => point[axis])
            for (const t of findTurns(curve, axis)) {
              const value = pointAt(curve, t)[axis]
              expect(value).toBeLessThan(Math.max(...values) + 2)
              expect(value).toBeGreaterThan(Math.min(...values) - 2)
            }
          }
        }
      }
      nodes.forEach((node, index) => {
        if (node.kind !== 'oncurve' || !node.smooth) return
        const into = directionOf(nodes.at(index - 1)!, node)
        const out = directionOf(node, nodes[(index + 1) % nodes.length]!)
        expect(turnBetween(into, out)).toBeLessThan(6)
      })
      expect(
        nodes.filter((node) => node.kind === 'oncurve' && !node.smooth)
      ).toHaveLength(4)
    }
  )

  it('does not cross itself where the curve is tighter than the stroke', () => {
    const tight = [on(0, 0), off(0, 60), off(60, 60), on(60, 0)]
    const hook = [on(0, 300), on(0, 40, true), off(0, 0), off(0, 0), on(200, 0)]
    for (const line of [tight, hook]) {
      for (const cut of ['square', 'level', 'round'] as const) {
        for (const endWeight of [100, 0]) {
          const nodes = outline(
            stroke(line, { cut, endWeight, weight: { x: 90, y: 90 } })
          )
          expect(countCrossings(trace(nodes))).toBe(0)
        }
      }
    }
  })

  it('runs out to a single point', () => {
    const nodes = outline(stroke(curved, { endWeight: 0 }))
    expect(nodes.filter(({ x, y }) => x === 0 && y === 0)).toHaveLength(1)
  })

  it('cuts ends level or upright, and rounds them without getting longer', () => {
    const slanted = [on(0, 0), on(300, 400)]
    const level = outline(stroke(slanted, { cut: 'level' }))
    expect(level.filter(({ y }) => y === 0)).toHaveLength(2)
    expect(level.filter(({ y }) => y === 400)).toHaveLength(2)
    const round = outline(stroke([on(0, 100), on(300, 100)], { cut: 'round' }))
    const xs = round.map(({ x }) => x)
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 300])
    expect(round.every((node) => node.kind !== 'oncurve' || node.smooth)).toBe(
      true
    )
  })

  it('keeps the way that a contour runs', () => {
    const area = (nodes: PathNode[]) =>
      nodes.reduce((sum, node, index) => {
        const next = nodes[(index + 1) % nodes.length]!
        return sum + node.x * next.y - next.x * node.y
      }, 0)
    const line = [on(0, 100), on(300, 100)]
    expect(area(outline(stroke(line)))).toBeGreaterThan(0)
    expect(area(outline(stroke(line, { isClockwise: true })))).toBeLessThan(0)
  })

  it('starts on the outline and uses whole units only', () => {
    for (const cut of ['square', 'level', 'round'] as const) {
      const nodes = outline(stroke(curved, { cut, startWeight: 40 }))
      expect(nodes[0]!.kind).toBe('oncurve')
      expect(nodes.every(({ x, y }) => x % 1 === 0 && y % 1 === 0)).toBe(true)
    }
  })

  it('has nothing to draw for a line without length', () => {
    expect(
      outlineStroke(stroke([on(5, 5), on(5, 5)]), { kind: 'cubic' })
    ).toBeNull()
  })

  it('copes with any line', () => {
    let seed = 7
    const random = (most: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % most
    }
    for (let round = 0; round < 150; round += 1) {
      const line = [on(random(900), random(900))]
      for (let count = random(4) + 1; count > 0; count -= 1) {
        if (random(2)) {
          line.push(
            off(random(900), random(900)),
            off(random(900), random(900))
          )
        }
        line.push(on(random(900), random(900)))
      }
      const nodes = outlineStroke(
        stroke(line, {
          cut: (['square', 'level', 'round'] as const)[random(3)]!,
          startWeight: random(101),
          endWeight: random(101),
          weight: { x: 1 + random(200), y: 1 + random(200) },
        }),
        { kind: random(2) ? 'cubic' : 'quadratic' }
      )
      expect(nodes!.length).toBeGreaterThan(2)
      expect(
        nodes!.every(({ x, y }) => Number.isInteger(x) && Number.isInteger(y))
      ).toBe(true)
    }
  })
})
