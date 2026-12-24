import { describe, expect, it } from 'vitest'
import type { PathNode } from '@/domain'
import {
  deviationBetween,
  pointAt,
  turnAt,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'
import { getArea } from '@/lib/strokes/stroke'
import {
  finishHandwriting,
  type HandwritingOptions,
} from '@/lib/writing/handwriting'
import { measureInk } from '@/lib/writing/inkEdge'
import { outlineInk } from '@/lib/writing/inkOutline'
import type { PenSample } from '@/lib/writing/samples'
import {
  drawByHand,
  HANDS,
  makeRandom,
  type Hand,
} from '@/lib/writing/testHands'

const WEIGHT = { x: 80, y: 60 }
const press = (share: number) =>
  0.05 + 0.4 * Math.min(1, share * 8) * Math.min(1, (1 - share) * 5)

type Kind = 'cubic' | 'quadratic'

const write = (
  samples: PenSample[],
  kind: Kind = 'cubic',
  more: Partial<HandwritingOptions> = {}
) => {
  const { ink } = finishHandwriting(samples, {
    weight: WEIGHT,
    shake: 4,
    isEven: false,
    isFlat: false,
    ...more,
  })
  return { ink, contours: outlineInk(ink, { kind }) }
}

const curvesOf = (nodes: PathNode[]): Curve[] => {
  const contour = readContour({ id: 'a', closed: true, nodes })!
  return contour.segments.flatMap((_, index) => listCurves(contour, index))
}

const trace = (nodes: PathNode[]) =>
  curvesOf(nodes).flatMap((curve) =>
    Array.from({ length: 12 }, (_, step) => pointAt(curve, step / 12))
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

const pointsOf = (contours: PathNode[][]) =>
  contours.flat().filter(({ kind }) => kind === 'oncurve')

const checkContours = (contours: PathNode[][], away: (at: Point) => number) => {
  for (const nodes of contours) {
    const line = trace(nodes)
    expect(countCrossings(line)).toBe(0)
    expect(
      nodes.every(({ x, y }) => Number.isInteger(x) && Number.isInteger(y))
    ).toBe(true)
    for (const point of line) expect(Math.abs(away(point))).toBeLessThan(5)
    const curves = curvesOf(nodes)
    const contour = readContour({ id: 'a', closed: true, nodes })!
    if (contour.segments.length !== curves.length) continue
    contour.knots.forEach((knot, index) => {
      if (!knot.smooth) return
      expect(turnAt(curves.at(index - 1)!, curves[index]!)).toBeLessThan(6)
    })
  }
}

const STYLES: Array<[string, Partial<HandwritingOptions>, Hand]> = [
  ['pen', {}, { pressureAt: press }],
  ['simulated', {}, {}],
  ['flat and even', { isEven: true, isFlat: true }, {}],
]

describe('the outline of handwriting', () => {
  for (const kind of ['cubic', 'quadratic'] as const) {
    it.each(STYLES)(`is clean in ${kind} curves, %s`, (_, options, hand) => {
      for (const curves of Object.values(HANDS)) {
        const samples = drawByHand(curves, { shake: 2, ...hand })
        const { ink, contours } = write(samples, kind, options)
        checkContours(contours, measureInk(ink))
        expect(pointsOf(contours).length).toBeLessThan(37)
      }
    })
  }

  it('takes few points for the plain strokes', () => {
    const count = (name: string, more?: Partial<HandwritingOptions>) =>
      pointsOf(
        write(
          drawByHand(HANDS[name]!, { shake: 2, pressureAt: press }),
          'cubic',
          more
        ).contours
      ).length
    expect(count('橫', { isEven: true, isFlat: true })).toBe(4)
    for (const name of ['橫', '撇', '捺', '點', '豎鉤']) {
      expect(count(name)).toBeLessThan(16)
    }
  })

  it('stays with the line that the hand meant', () => {
    for (const curves of Object.values(HANDS)) {
      const meant = curves.flatMap((curve) =>
        Array.from({ length: 41 }, (_, step) => pointAt(curve, step / 40))
      )
      const { ink } = write(drawByHand(curves, { shake: 2 }))
      expect(deviationBetween(ink.places, meant)).toBeLessThan(6)
    }
  })

  it('keeps the hole of a loop, which runs the other way', () => {
    const samples = drawByHand(HANDS['loop']!)
    const { contours } = write(samples)
    expect(contours).toHaveLength(2)
    const areas = contours.map(getArea).sort((one, other) => one - other)
    expect(areas[0]).toBeLessThan(0)
    expect(areas[1]).toBeGreaterThan(0)
    const { ink } = write(samples)
    const turned = outlineInk(ink, { kind: 'cubic', isClockwise: true })
    expect(turned.map(getArea).sort((a, b) => b - a)[0]).toBeGreaterThan(0)
    expect(Math.min(...turned.map(getArea))).toBeCloseTo(-areas[1]!, -2)
  })

  it('has a point where it is highest, lowest and widest', () => {
    const { contours } = write(drawByHand(HANDS['loop']!))
    const line = contours.flatMap(trace)
    const points = pointsOf(contours)
    for (const axis of ['x', 'y'] as const) {
      for (const pick of [Math.min, Math.max]) {
        const goal = pick(...line.map((point) => point[axis]))
        const own = pick(...points.map((point) => point[axis]))
        expect(Math.abs(goal - own)).toBeLessThanOrEqual(1)
      }
    }
  })

  it('draws a dot where the pen only touched', () => {
    const { contours } = write([{ x: 200, y: 300, pressure: 0.4, time: 0 }])
    expect(contours).toHaveLength(1)
    expect(pointsOf(contours)).toHaveLength(4)
    const xs = trace(contours[0]!).map(({ x }) => x)
    expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(400, 0)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(50)
  })

  it('is cut off across the stroke when it has flat ends', () => {
    const { contours } = write(
      drawByHand(HANDS['橫']!, { shake: 0 }),
      'cubic',
      {
        isEven: true,
        isFlat: true,
      }
    )
    const nodes = contours[0]!
    const xs = nodes.map(({ x }) => x)
    expect(Math.min(...xs)).toBeGreaterThan(95)
    expect(Math.max(...xs)).toBeLessThan(905)
  })

  it('stays clean however the hand scribbles', () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const random = makeRandom(seed)
      const place = () => ({ x: 100 + random() * 800, y: random() * 800 })
      let from = place()
      const curves = Array.from({ length: 2 + (seed % 4) }, () => {
        const curve = [from, place(), place(), place()]
        from = curve[3]!
        return curve
      })
      const { ink, contours } = write(
        drawByHand(curves, { seed, pressureAt: press, speed: 2 }),
        seed % 2 ? 'cubic' : 'quadratic'
      )
      checkContours(contours, measureInk(ink))
    }
  }, 20_000)
})
