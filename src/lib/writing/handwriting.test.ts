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

const areaOf = (points: Point[]) =>
  points.reduce((sum, { x, y }, index) => {
    const next = points[(index + 1) % points.length]!
    return sum + (x * next.y - next.x * y) / 2
  }, 0)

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

  const isInside = (line: Point[], { x, y }: Point) =>
    line.filter((from, index) => {
      const to = line[(index + 1) % line.length]!
      const share = (y - from.y) / (to.y - from.y)
      return from.y > y !== to.y > y && x < from.x + share * (to.x - from.x)
    }).length %
      2 ===
    1

  // The pressure comes from nothing and goes back to nothing, as with a pen.
  it.each([
    [80, 60, 0.1, 1],
    [80, 60, 0.05, 1],
    [40, 30, 0.2, 1],
    [40, 30, 0.07, 1],
    [25, 18, 0.3, 1],
    [25, 18, 0.05, 1],
    [4, 4, 0.45, 1],
    [2, 2, 0.1, 1],
    [160, 120, 0.1, 2],
  ])(
    'keeps a stroke of %i/%i at a pressure of %d whole',
    (x, y, peak, scale) => {
      for (const name of ['捺', '點', '撇', '橫折鉤']) {
        const curves = HANDS[name]!.map((curve) =>
          curve.map((point) => ({ x: point.x * scale, y: point.y * scale }))
        )
        for (const seed of [2, 3, 7, 12, 15]) {
          const samples = drawByHand(curves, {
            seed,
            shake: 1.5,
            pressureAt: (at) =>
              peak * Math.min(1, at * 10) * Math.min(1, (1 - at) * 10),
          })
          const { ink, contours } = write(
            samples,
            seed % 2 ? 'cubic' : 'quadratic',
            { weight: { x, y } }
          )
          expect(contours).toHaveLength(1)
          const line = trace(contours[0]!)
          expect(areaOf(line)).toBeGreaterThan(0)
          expect(countCrossings(line)).toBe(0)
          const away = measureInk(ink)
          for (const point of line) expect(away(point)).toBeLessThan(5)
          const wide = ink.places.filter(({ radius }) => radius > 4)
          expect(wide.every((place) => isInside(line, place))).toBe(true)
          const reach = (points: Point[]) =>
            Math.max(...points.map((point) => point.x)) -
            Math.min(...points.map((point) => point.x))
          expect(reach(line)).toBeGreaterThan(reach(ink.places) - 4)
        }
      }
    },
    20_000
  )

  it.each([1, 2, 3, 4, 6, 10])('draws a dot of radius %i', (radius) => {
    for (const kind of ['cubic', 'quadratic'] as const) {
      for (const isClockwise of [false, true]) {
        const ink = { places: [{ x: 200, y: 300, radius }] }
        const [nodes, ...others] = outlineInk(ink, { kind, isClockwise })
        expect(others).toEqual([])
        const xs = trace(nodes!).map(({ x }) => x)
        expect(Math.max(...xs) - Math.min(...xs)).toBe(2 * radius)
        expect(getArea(nodes!) < 0).toBe(isClockwise)
      }
    }
  })

  it('never comes out empty, however short and thin', () => {
    for (const length of [0.2, 1, 2, 4, 9, 20]) {
      for (const radius of [0.2, 1.5, 4, 9]) {
        for (const isCut of [false, true]) {
          const places = [0, 0.5, 1].map((t) => ({
            x: 100 + length * t,
            y: 100 + (length / 3) * t,
            radius,
          }))
          const way = { x: 0.95, y: 0.32 }
          const cuts = isCut ? { start: way, end: way } : undefined
          const contours = outlineInk({ places, cuts }, { kind: 'cubic' })
          expect(contours).toHaveLength(1)
          const area = areaOf(trace(contours[0]!))
          expect({ length, radius, isCut, isEmpty: area <= 0 }).toEqual({
            length,
            radius,
            isCut,
            isEmpty: false,
          })
        }
      }
    }
  })

  it('does not thicken thin ink', () => {
    const places = Array.from({ length: 100 }, (_, index) => ({
      x: 100 + index * 5,
      y: 100 + index * 2,
      radius: 1.5,
    }))
    const [nodes] = outlineInk({ places }, { kind: 'cubic' })
    const length = Math.hypot(495, 198)
    expect(areaOf(trace(nodes!)) / length).toBeGreaterThan(2)
    expect(areaOf(trace(nodes!)) / length).toBeLessThan(3.6)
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
