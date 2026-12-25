import { expect, it } from 'vitest'
import type { PathNode, StrokeCut, StrokeNode } from '@/domain'
import {
  deviationBetween,
  pointAt,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { flattenContour } from '@/lib/qualityCheck/polygonGeometry'
import type { Stroke } from '@/lib/strokes/stroke'
import { outlineStroke, outlineStrokes } from '@/lib/strokes/strokeOutline'

const CUTS = ['square', 'level', 'round'] as const

// A star is a point of the line, an s a smooth one.
const lineOf = (text: string): StrokeNode[] =>
  text.split(' ').map((item) => {
    const [x, y] = item.replace(/^[*s]/, '').split(',').map(Number)
    return {
      x: x!,
      y: y!,
      kind: /^[*s]/.test(item) ? 'oncurve' : 'offcurve',
      ...(item.startsWith('s') ? { smooth: true } : {}),
    }
  })

const SHAPES = {
  橫: '*100,400 *900,400',
  豎: '*500,800 *500,0',
  撇: '*650,800 640,450 480,200 *150,50',
  捺: '*300,750 380,480 600,160 *900,60',
  點: '*420,700 480,640 540,560 *570,470',
  提: '*300,200 *700,420',
  豎撇: '*600,800 s600,400 600,250 500,100 *350,0',
  豎鉤: '*500,800 *500,60 *390,124',
  豎提: '*400,800 *400,100 *520,220',
  橫折鉤: '*200,700 *800,700 *760,100 *640,140',
  豎彎鉤:
    '*300,800 s300,180 300,120 330,90 s390,90 s700,90 750,90 780,110 s780,150 *780,220',
  彎鉤: '*300,800 560,650 620,250 *520,40 480,30 430,30 *340,90',
  S: '*250,750 420,900 500,600 s550,420 600,200 680,60 *820,160',
  乙: '*200,750 *750,750 *280,220 150,60 230,50 s450,50 700,50 780,90 *800,280',
  臥鉤: '*200,500 230,200 330,80 *700,80 *680,300',
}

const makeStroke = (
  line: StrokeNode[],
  [x, y]: readonly [number, number],
  cut: StrokeCut
): Stroke => ({
  line,
  weight: { x, y },
  cut,
  startWeight: 100,
  endWeight: 100,
})

const trace = (nodes: PathNode[]) => {
  const points: Point[] = []
  let curve: Curve = []
  for (const { x, y, kind } of [...nodes, nodes[0]!]) {
    curve.push({ x, y })
    if (kind === 'offcurve' || curve.length < 2) continue
    const steps = curve.length === 2 ? 1 : 24
    for (let step = 0; step < steps; step += 1) {
      points.push(pointAt(curve, step / steps))
    }
    curve = [{ x, y }]
  }
  return points
}

const crossesItself = (nodes: PathNode[]) => {
  const points = trace(nodes)
  const sideOf = (a: Point, b: Point, c: Point) =>
    Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
  return points.some((a, one) => {
    const b = points[(one + 1) % points.length]!
    return points.some((c, other) => {
      const d = points[(other + 1) % points.length]!
      return (
        sideOf(a, b, c) * sideOf(a, b, d) < 0 &&
        sideOf(c, d, a) * sideOf(c, d, b) < 0
      )
    })
  })
}

const kindsOf = (nodes: PathNode[]) =>
  nodes.map((node) => (node.kind === 'oncurve' ? node.segmentType : 'handle'))

const heightOf = (nodes: PathNode[]) =>
  Math.max(...nodes.map(({ y }) => y)) - Math.min(...nodes.map(({ y }) => y))

it.each([80, 120, 160])(
  'keeps a hook that is shorter than its stem of %i is thick in one piece',
  (weight) => {
    for (const cut of CUTS) {
      for (const length of [20, 40, 60, 80, 100, 130, 170]) {
        for (const angle of [30, 45, -10]) {
          const turn = (angle * Math.PI) / 180
          const line = lineOf('*500,800 *500,120 *0,0')
          line[2] = {
            kind: 'oncurve',
            x: Math.round(500 - Math.cos(turn) * length),
            y: Math.round(120 + Math.sin(turn) * length),
          }
          for (const points of [line, line.toReversed()]) {
            const nodes = outlineStroke(
              makeStroke(points, [weight, weight], cut),
              { kind: 'cubic' }
            )!
            const name = `${cut} ${length} ${angle}`
            expect(crossesItself(nodes), name).toBe(false)
            expect(heightOf(nodes), name).toBeGreaterThan(680)
          }
        }
      }
    }
  }
)

it('ends the inner side of a short hook where the stem meets its end', () => {
  const nodes = outlineStroke(
    makeStroke(lineOf('*500,800 *500,120 *440,120'), [160, 160], 'square'),
    { kind: 'cubic' }
  )!
  // The end lies within the stem, so all that is left is the stem.
  expect(nodes.map(({ x, y }) => [x, y])).toEqual([
    [420, 800],
    [420, 40],
    [580, 40],
    [580, 800],
  ])
})

const WEIGHTS = [
  [
    [40, 40],
    [120, 120],
  ],
  [
    [60, 60],
    [110, 110],
  ],
  [
    [50, 20],
    [110, 35],
  ],
  [
    [40, 30],
    [160, 140],
  ],
] as const

it.each(Object.entries(SHAPES))(
  'gives a light and a bold %s the same points',
  (name, text) => {
    const line = lineOf(text)
    for (const pair of WEIGHTS) {
      for (const cut of CUTS) {
        for (const kind of ['cubic', 'quadratic'] as const) {
          const [light, bold] = outlineStrokes(
            pair.map((weight) => makeStroke(line, weight, cut)),
            { kind }
          )!
          expect(kindsOf(light!)).toEqual(kindsOf(bold!))
          if (kind === 'quadratic') continue
          expect(crossesItself(light!), `${name} ${cut} ${pair[0]}`).toBe(false)
          expect(crossesItself(bold!), `${name} ${cut} ${pair[1]}`).toBe(false)
        }
      }
    }
  }
)

const gapBetween = (one: PathNode[], other: PathNode[]) => {
  const [from, to] = [one, other].map((nodes) => {
    const points = flattenContour(nodes)
    return [...points, points[0]!]
  })
  return deviationBetween(from!, to!)
}

const WITH_CORNER = {
  S: [
    '*250,750 420,900 500,600 *550,420 640,330 680,60 *820,160',
    '*250,750 420,900 500,600 s550,420 600,240 680,60 *820,160',
  ],
  豎撇: [
    '*600,800 *600,400 640,250 500,100 *350,0',
    '*600,800 s600,400 600,250 500,100 *350,0',
  ],
  折: ['*200,700 *500,700 *800,620', '*200,700 *500,700 *800,700'],
} as const

it.each(Object.entries(WITH_CORNER))(
  'gives %s the same points where only one master has a corner',
  (name, texts) => {
    for (const cut of CUTS) {
      for (const [light, bold] of WEIGHTS) {
        const strokes = [light, bold].map((weight, index) => ({
          ...makeStroke(lineOf(texts[index]!), weight, cut),
          // Its two parts still get thinner as one.
          endWeight: 40,
        }))
        const nodes = outlineStrokes(strokes, { kind: 'cubic' })!
        const label = `${name} ${cut} ${bold}`
        expect(kindsOf(nodes[0]!), label).toEqual(kindsOf(nodes[1]!))
        strokes.forEach((stroke, index) => {
          const alone = outlineStroke(stroke, { kind: 'cubic' })!
          expect(gapBetween(nodes[index]!, alone), label).toBeLessThan(3.5)
        })
      }
    }
  }
)

it.each([
  ['*540,290 *500,650 *800,300', '*420,300 *500,650 *800,300'],
  ['*470,300 *500,700 *530,300', '*300,300 *500,700 *700,300'],
  [
    '*480,250 500,400 490,500 *500,700 510,500 500,400 *525,250',
    '*300,250 400,400 450,500 *500,700 550,500 600,400 *700,250',
  ],
])(
  'keeps the point of a corner that is too sharp in %s only',
  (sharp, wide) => {
    for (const cut of CUTS) {
      for (const kind of ['cubic', 'quadratic'] as const) {
        const strokes = [sharp, wide].map((text) =>
          makeStroke(lineOf(text), [60, 60], cut)
        )
        const nodes = outlineStrokes(strokes, { kind })!
        expect(kindsOf(nodes[0]!), cut).toEqual(kindsOf(nodes[1]!))
        strokes.forEach((stroke, index) => {
          const alone = outlineStroke(stroke, { kind })!
          expect(gapBetween(nodes[index]!, alone), cut).toBeLessThan(1.5)
        })
      }
    }
  }
)

it('fits masters where a corner turns the other way in one', () => {
  for (const cut of ['square', 'level'] as const) {
    const nodes = outlineStrokes(
      [
        makeStroke(lineOf('*500,800 *295,39 *380,150'), [110, 88], cut),
        makeStroke(lineOf('*500,800 *500,60 *380,150'), [40, 32], cut),
      ],
      { kind: 'cubic' }
    )
    expect(nodes, cut).not.toBeNull()
    expect(kindsOf(nodes![0]!), cut).toEqual(kindsOf(nodes![1]!))
  }
})
