import { describe, expect, it } from 'vitest'
import type { Curve } from '@/lib/overlaps/arrangement'
import { drawsTheSame, uniteContours } from '@/lib/overlaps/uniteContours'

type Contour = Curve[]

const polygon = (...points: number[][]): Contour =>
  points.map((point, index) => [
    ...point,
    ...points[(index + 1) % points.length]!,
  ])

const box = (x: number, y: number, width: number, height: number) =>
  polygon([x, y], [x + width, y], [x + width, y + height], [x, y + height])

const turned = (contour: Contour): Contour =>
  contour
    .map((curve) =>
      Array.from({ length: curve.length / 2 }, (_, index) =>
        curve.slice(index * 2, index * 2 + 2)
      )
        .reverse()
        .flat()
    )
    .reverse()

const circle = (x: number, y: number, radius: number): Contour => {
  const arm = Math.round(radius * 0.552)
  const at = (...offsets: number[]) =>
    offsets.map((offset, index) => (index % 2 === 0 ? x : y) + offset)
  return [
    at(radius, 0, radius, arm, arm, radius, 0, radius),
    at(0, radius, -arm, radius, -radius, arm, -radius, 0),
    at(-radius, 0, -radius, -arm, -arm, -radius, 0, -radius),
    at(0, -radius, arm, -radius, radius, -arm, radius, 0),
  ]
}

// Eight controls, with the points between them at half units.
const quadraticBlob = (x: number, y: number, size: number): Contour => {
  const controls = [
    [2, 0],
    [5, 0],
    [7, 2],
    [7, 5],
    [5, 7],
    [2, 7],
    [0, 5],
    [0, 2],
  ].map(([dx, dy]) => [x + dx! * size, y + dy! * size])
  const ends = controls.map((control, index) => {
    const next = controls[(index + 1) % 8]!
    return [(control[0]! + next[0]!) / 2, (control[1]! + next[1]!) / 2]
  })
  return controls.map((control, index) => [
    ...ends[(index + 7) % 8]!,
    ...control,
    ...ends[index]!,
  ])
}

// The area that is drawn, by a method that shares nothing with the code.
const measureInk = (contours: Contour[], step = 0.5) => {
  const rows = new Map<number, [number, number][]>()
  for (const curve of contours.flat()) {
    const count = curve.length === 4 ? 1 : 40
    const pointAt = (t: number) => {
      let points = Array.from({ length: curve.length / 2 }, (_, index) =>
        curve.slice(index * 2, index * 2 + 2)
      )
      while (points.length > 1) {
        points = points
          .slice(1)
          .map((point, index) =>
            point.map(
              (value, axis) => points[index]![axis]! * (1 - t) + value * t
            )
          )
      }
      return points[0]!
    }
    for (let index = 0; index < count; index += 1) {
      const [x0, y0] = pointAt(index / count) as [number, number]
      const [x1, y1] = pointAt((index + 1) / count) as [number, number]
      const least = Math.ceil(Math.min(y0, y1) / step - 0.37)
      const most = Math.max(y0, y1) / step - 0.37
      for (let row = least; row < most; row += 1) {
        const x = x0 + ((x1 - x0) * ((row + 0.37) * step - y0)) / (y1 - y0)
        rows.set(row, [...(rows.get(row) ?? []), [x, y1 > y0 ? 1 : -1]])
      }
    }
  }
  let area = 0
  for (const crossings of rows.values()) {
    crossings.sort((left, right) => left[0] - right[0])
    let winding = 0
    crossings.forEach(([x, way], index) => {
      if (winding !== 0) area += (x - crossings[index - 1]![0]) * step
      winding += way
    })
  }
  return area
}

const signedArea = (contour: Contour) => {
  const points = contour.flatMap((curve) => curve.slice(0, -2))
  let area = 0
  for (let at = 0; at < points.length; at += 2) {
    const next = (at + 2) % points.length
    area += points[at]! * points[next + 1]! - points[next]! * points[at + 1]!
  }
  return area / 2
}

const unite = (contours: Contour[]) => {
  const result = uniteContours(contours)
  if (result.status !== 'united') throw new Error(result.status)
  return result.contours
}

const expectSameInk = (before: Contour[], after: Contour[]) => {
  const ink = measureInk(before)
  expect(Math.abs(measureInk(after) - ink) / ink).toBeLessThan(0.001)
}

describe('uniteContours', () => {
  it('joins crossing strokes into one outline without extra points', () => {
    const cross = [box(0, 40, 100, 20), box(40, 0, 20, 100)]
    const united = unite(cross)
    expect(united).toHaveLength(1)
    expect(united[0]).toHaveLength(12)
    expect(measureInk(united)).toBeCloseTo(3600, 5)
  })

  it('keeps what the strokes enclose open', () => {
    const well = [
      box(0, 30, 100, 10),
      box(0, 60, 100, 10),
      box(30, 0, 10, 100),
      box(60, 0, 10, 100),
    ]
    const [outside, inside, ...others] = unite(well)
    expect(others).toEqual([])
    expect(signedArea(outside!)).toBeGreaterThan(0)
    expect(signedArea(inside!)).toBe(-400)
  })

  it('leaves outlines alone that do not overlap', () => {
    const ring = [circle(500, 500, 300), turned(circle(500, 500, 200))]
    const cases = [
      [box(0, 0, 10, 10)],
      ring,
      [...ring, circle(500, 500, 100)],
      // Meeting at a corner, and at the top of a curve.
      [box(0, 0, 10, 10), box(10, 10, 10, 10)],
      [circle(0, 0, 100), circle(200, 0, 100)],
      [circle(0, 0, 100), box(100, -50, 20, 100)],
      // Drawn against each other, though both are ink.
      [box(0, 0, 10, 10), turned(box(20, 0, 10, 10))],
      [quadraticBlob(0, 0, 10)],
      // One contour that touches itself at a corner.
      [
        polygon(
          [0, 0],
          [50, 0],
          [50, 50],
          [100, 50],
          [100, 100],
          [50, 100],
          [50, 50],
          [0, 50]
        ),
      ],
    ]
    for (const contours of cases) {
      expect(uniteContours(contours)).toEqual({ status: 'clean' })
    }
  })

  it('drops contours that another one covers', () => {
    const outer = circle(500, 500, 300)
    expect(unite([circle(500, 500, 100), outer])).toEqual([outer])
    expect(unite([outer, outer])).toEqual([outer])
  })

  it('joins parts that share an edge, without points along it', () => {
    expect(unite([box(0, 0, 100, 10), box(100, 0, 50, 10)])).toEqual([
      polygon([0, 0], [150, 0], [150, 10], [0, 10]),
    ])
    const [level, ...others] = unite([
      box(0, 0, 100, 10),
      box(60, 0, 100, 10),
      box(30, 5, 10, 60),
    ])
    expect(others).toEqual([])
    expect(level).toHaveLength(8)
  })

  it('keeps the direction in which the outlines run', () => {
    const cross = [box(0, 40, 100, 20), box(40, 0, 20, 100)]
    const [backwards] = unite(cross.map(turned))
    expect(signedArea(backwards!)).toBe(-3600)
  })

  it('draws strokes against each other as the canvas does', () => {
    const cross = [box(0, 40, 100, 20), turned(box(40, 0, 20, 100))]
    const united = unite(cross)
    expect(measureInk(united)).toBeCloseTo(measureInk(cross), 5)
    expect(measureInk(united)).toBeCloseTo(3200, 5)
  })

  it('opens a contour that crosses itself', () => {
    const loop = [
      polygon([0, 0], [100, 0], [100, 20], [60, 20], [60, 80], [40, 80]),
      polygon([0, 0], [200, 0], [200, 100], [50, 100], [50, -50], [0, -50]),
    ]
    for (const contour of loop.slice(1)) {
      const united = unite([contour])
      expectSameInk([contour], united)
      expect(uniteContours(united).status).toBe('clean')
    }
    expect(
      uniteContours([
        [
          [0, 0, 300, 200, -200, 200, 100, 0],
          [100, 0, 0, 0],
        ],
      ]).status
    ).toBe('united')
  })

  it('leaves untouched curves exactly as they are', () => {
    const ring = [circle(500, 500, 300), turned(circle(500, 500, 200))]
    const far = [circle(1500, 500, 300), turned(circle(1500, 500, 200))]
    const united = unite([...ring, box(450, 100, 100, 800), ...far])
    expect(united.slice(-2)).toEqual(far)
    const backwards = [...ring, box(450, 100, 100, 800), ...far].map(turned)
    expect(unite(backwards).slice(-2)).toEqual(far.map(turned))
  })

  it('keeps points that somebody drew on a straight line', () => {
    const dotted = polygon([0, 0], [50, 0], [100, 0], [100, 20], [0, 20])
    const [united] = unite([dotted, box(60, 10, 20, 100)])
    expect(united!.map(([x, y]) => [x, y])).toContainEqual([50, 0])
  })

  it('keeps quadratic curves quadratic, with points at whole units', () => {
    const blobs = [quadraticBlob(1, 3, 11), quadraticBlob(41, 20, 13)]
    const united = unite(blobs)
    expectSameInk(blobs, united)
    const curves = united.flat()
    expect(curves.every(({ length }) => length <= 6)).toBe(true)
    curves.forEach((curve) => {
      const [x, y] = curve
      const before = curves.find((other) => {
        const [endX, endY] = other.slice(-2)
        return endX === x && endY === y
      })!
      const isImplied =
        (before[2]! + curve[2]!) / 2 === x && (before[3]! + curve[3]!) / 2 === y
      expect(isImplied || (Number.isInteger(x) && Number.isInteger(y))).toBe(
        true
      )
      expect(curve.slice(2, -2).every(Number.isInteger)).toBe(true)
    })
  })

  it('leaves no slivers where slanted strokes meet', () => {
    const slanted = [
      polygon([0, 0], [300, 101], [297, 111], [-3, 10]),
      polygon([150, 40], [313, 95], [310, 105], [148, 51]),
    ]
    const united = unite(slanted)
    expect(united).toHaveLength(1)
    expectSameInk(slanted, united)
  })
})

describe('drawsTheSame', () => {
  it('finds a stroke that is gone', () => {
    const strokes = [box(0, 40, 1000, 60), box(400, 0, 60, 1000)]
    expect(drawsTheSame(strokes, unite(strokes))).toBe(true)
    expect(drawsTheSame(strokes, strokes.slice(1))).toBe(false)
    expect(drawsTheSame(strokes, [...strokes, box(700, 700, 60, 60)])).toBe(
      false
    )
  })

  it('finds a hairline that is gone', () => {
    const lines = [
      polygon([576, 466], [577, 467], [601, 14], [600, 14]),
      polygon([220, 529], [220, 530], [826, 136], [826, 135]),
    ]
    expect(drawsTheSame(lines, lines)).toBe(true)
    expect(drawsTheSame(lines, lines.slice(1))).toBe(false)
    expect(drawsTheSame(lines, [])).toBe(false)
    expect(uniteContours(lines).status).toBe('failed')
  })
})

const makeRandom = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

// A stroke of the kind people draw: two long sides, some of them bent.
const makeStroke = (random: () => number, isQuadratic: boolean): Contour => {
  const [x0, y0] = [random() * 900, random() * 900]
  const angle = random() < 0.5 ? (random() < 0.5 ? 0 : 1.5708) : random() * 6.3
  const length = 80 + random() * 700
  const weight = 15 + random() * 80
  const bend = random() < 0.5 ? 0 : (random() - 0.5) * length
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const at = (along: number, across: number) => [
    Math.round(x0 + cos * along - sin * across),
    Math.round(y0 + sin * along + cos * across),
  ]
  const [a, b, c, d] = [
    at(0, 0),
    at(length, 0),
    at(length, weight),
    at(0, weight),
  ]
  if (bend === 0) return polygon(a!, b!, c!, d!)
  const side = (from: number[], to: number[], across: number, way: 1 | -1) =>
    isQuadratic
      ? [...from, ...at(length / 2, across + bend), ...to]
      : [
          ...from,
          ...at(length * (0.5 - way * 0.2), across + bend),
          ...at(length * (0.5 + way * 0.2), across + bend),
          ...to,
        ]
  return [
    side(a!, b!, 0, 1),
    [...b!, ...c!],
    side(c!, d!, weight, -1),
    [...d!, ...a!],
  ]
}

describe('tiny edges', () => {
  const unitesCleanly = (contours: Contour[]) =>
    expect(uniteContours(unite(contours)).status).toBe('clean')

  it('settles where two vertices are half a unit apart', () => {
    const left: Contour = [
      [610.5, 62.5, 624, 64, 634, 63.5],
      [634, 63.5, 644, 64, 653, 62],
      [653, 62, 653, 20],
      [653, 20, 610.5, 20],
      [610.5, 20, 610.5, 62.5],
    ]
    unitesCleanly([left, box(634, 40, 40, 24)])
  })

  it('closes an outline where a corner turns within one unit', () => {
    unitesCleanly([
      [
        [802, 1, 752, 54, 712, 132],
        [712, 132, 711, 133, 712, 133],
        [712, 133, 671, 89, 630, 57],
        [630, 57, 802, 1],
      ],
      box(640, 0, 20, 100),
    ])
  })
})

describe('random characters', () => {
  it.each([
    [1, false],
    [2, true],
    [3, false],
    [4, true],
  ])('of made-up strokes lose no ink (%i)', (seed, isQuadratic) => {
    const random = makeRandom(seed)
    for (let index = 0; index < 25; index += 1) {
      const strokes = Array.from(
        { length: 3 + Math.floor(random() * 12) },
        () => makeStroke(random, isQuadratic)
      )
      const result = uniteContours(strokes)
      if (result.status === 'clean') continue
      expect(result.status).toBe('united')
      if (result.status !== 'united') continue
      const compare = (step: number) =>
        Math.abs(
          measureInk(result.contours, step) / measureInk(strokes, step) - 1
        )
      const isClose = compare(2) < 0.0005 || compare(0.2) < 0.001
      expect(isClose).toBe(true)
      expect(uniteContours(result.contours).status).toBe('clean')
    }
  })
})
