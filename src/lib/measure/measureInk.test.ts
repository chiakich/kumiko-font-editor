import { describe, expect, it } from 'vitest'
import type { Point } from '@/sceneView/SceneView'
import { VarPackedPath } from '@/font/VarPackedPath'
import { crossInk, readInk, type Ink } from '@/lib/measure/ink'
import {
  measureFromSide,
  measureGaps,
  measureThickness,
} from '@/lib/measure/measureInk'

const on = (x: number, y: number): Point => ({ x, y, type: 'onCurve' })
const quad = (x: number, y: number): Point => ({
  x,
  y,
  type: 'offCurveQuad',
})
const shapeOf = (...contours: Point[][]) =>
  VarPackedPath.fromUnpackedContours(
    contours.map((points) => ({ points, isClosed: true }))
  )
const box = (x: number, y: number, width: number, height: number) => [
  on(x, y),
  on(x + width, y),
  on(x + width, y + height),
  on(x, y + height),
]
const turned = (points: Point[], degrees: number) => {
  const angle = (degrees * Math.PI) / 180
  return points.map(({ x, y }) =>
    on(
      x * Math.cos(angle) - y * Math.sin(angle),
      x * Math.sin(angle) + y * Math.cos(angle)
    )
  )
}
const thickness = (contours: Point[][], x: number, y: number) =>
  measureThickness(readInk([shapeOf(...contours)]), { x, y })

const LEVEL = box(100, 300, 600, 60)
const UPRIGHT = box(350, 0, 80, 700)

describe('the thickness of a stroke', () => {
  it('is measured across level and upright strokes', () => {
    expect(thickness([LEVEL], 200, 310)).toMatchObject({
      size: 60,
      way: 'level',
    })
    expect(thickness([UPRIGHT], 425, 100)).toMatchObject({
      size: 80,
      way: 'upright',
    })
  })

  it('is measured straight across a slanted stroke, without a way', () => {
    const slanted = turned(box(0, -30, 600, 60), 40)
    const [at] = turned([on(300, 5)], 40)
    const found = thickness([slanted], at!.x, at!.y)!
    expect(found.size).toBeCloseTo(60, 5)
    expect(found.way).toBeNull()
  })

  it('belongs to the nearer stroke beside a crossing', () => {
    const cross = [LEVEL, UPRIGHT]
    expect(thickness(cross, 300, 330)).toMatchObject({ size: 60 })
    expect(thickness(cross, 390, 420)).toMatchObject({ size: 80 })
  })

  it('is one of the two where strokes lie over each other', () => {
    const cross = [LEVEL, UPRIGHT]
    expect(thickness(cross, 390, 330)).toMatchObject({ size: 60 })
    const ink = readInk([shapeOf(...cross)])
    const [left, right] = [on(100, 300), on(700, 300)]
    expect(measureFromSide(ink, left, right)?.size).toBe(60)
    // The counter is no stroke, also where one goes through it.
    const ring = [box(0, 0, 400, 400), [...box(150, 180, 100, 40)].reverse()]
    expect(thickness([...ring, UPRIGHT], 200, 200)).toBeNull()
    expect(thickness([...ring, box(180, -50, 40, 500)], 200, 200)!.size).toBe(
      40
    )
  })

  it('is the thickness where strokes cross close together', () => {
    // An upright of 100 and three level strokes of 80 with 55 between them.
    const rows = [0, 135, 270]
    const merged = [
      on(0, -60),
      on(100, -60),
      ...rows.flatMap((y) => [
        on(100, y),
        on(400, y),
        on(400, y + 80),
        on(100, y + 80),
      ]),
      on(100, 460),
      on(0, 460),
      ...rows
        .toReversed()
        .flatMap((y) => [
          on(0, y + 80),
          on(-300, y + 80),
          on(-300, y),
          on(0, y),
        ]),
    ]
    for (let y = -50; y < 460; y += 21) {
      expect([80, 100]).toContain(Math.round(thickness([merged], 50, y)!.size))
    }
    expect(thickness([merged], 50, 108)!.size).toBe(100)
  })

  it('is the thickness in a thin strip beside a slanted crossing', () => {
    const bar = box(-300, -11, 600, 22)
    const slanted = turned(box(-300, -44, 600, 88), 74)
    for (let x = -120; x <= 120; x += 8) {
      for (const y of [-10.5, -6, 0, 6, 10.5]) {
        expect(thickness([bar, slanted], x, y)!.size).toBeLessThan(90)
      }
    }
  })

  it('does not take the end of a stroke for its thickness', () => {
    expect(thickness([LEVEL], 104, 330)).toMatchObject({ size: 60 })
    expect(thickness([UPRIGHT], 390, 3)).toMatchObject({ size: 80 })
  })

  it('goes through overlapping and touching contours', () => {
    const halves = [box(100, 300, 600, 35), box(100, 325, 600, 35)]
    expect(thickness(halves, 300, 310)).toMatchObject({ size: 60 })
    const touching = [box(100, 300, 600, 30), box(100, 330, 600, 30)]
    expect(thickness(touching, 300, 310)).toMatchObject({ size: 60 })
  })

  it('counts each shape by itself, also one that was mirrored', () => {
    const mirrored = [...box(100, 325, 600, 35)].reverse()
    const ink = readInk([shapeOf(box(100, 300, 600, 35)), shapeOf(mirrored)])
    expect(measureThickness(ink, { x: 300, y: 330 })).toMatchObject({
      size: 60,
    })
  })

  it('leaves out counters and open contours', () => {
    const ring = [box(0, 0, 400, 400), [...box(50, 50, 300, 300)].reverse()]
    expect(thickness(ring, 200, 20)).toMatchObject({ size: 50, way: 'level' })
    expect(thickness(ring, 200, 200)).toBeNull()
    const open = VarPackedPath.fromUnpackedContours([
      { points: LEVEL, isClosed: false },
    ])
    expect(measureThickness(readInk([open]), { x: 300, y: 330 })).toBeNull()
  })

  it('reads quadratic curves and a first point that is repeated', () => {
    const ends = [
      on(100, 300),
      on(700, 300),
      quad(730, 330),
      on(700, 360),
      on(100, 360),
      quad(70, 330),
      on(100, 300),
    ]
    expect(thickness([ends], 400, 320)).toMatchObject({
      size: 60,
      way: 'level',
    })
  })

  it('gives no way to a dot or the block of a serif', () => {
    expect(thickness([box(0, 0, 60, 60)], 30, 30)?.way).toBeNull()
    const serif = [
      on(100, 300),
      on(700, 300),
      on(700, 325),
      on(640, 390),
      on(615, 325),
      on(100, 325),
    ]
    expect(thickness([serif], 640, 350)?.way).toBeNull()
    expect(thickness([serif], 300, 310)).toMatchObject({
      size: 25,
      way: 'level',
    })
  })

  it('gives no way to a stroke that tapers', () => {
    const tapered = [on(0, 0), on(600, 0), on(600, 30), on(0, 70)]
    const found = thickness([tapered], 300, 20)!
    expect(found.size).toBeCloseTo(50, 0)
    expect(found.way).toBeNull()
  })

  it('does not take a corner for a thick stroke', () => {
    const corner = [
      on(0, 300),
      on(510, 300),
      on(510, 200),
      on(600, 200),
      on(600, 360),
      on(0, 360),
    ]
    expect(thickness([corner], 580, 350)?.way).toBeNull()
    expect(thickness([corner], 200, 330)).toMatchObject({ way: 'level' })
  })

  it('goes through the middle of a dot, also from its edge', () => {
    const dot = Array.from({ length: 24 }, (_, index) => {
      const angle = (index * Math.PI) / 12
      return on(50 * Math.cos(angle), 50 * Math.sin(angle))
    })
    for (const [x, y] of [
      [0, 0],
      [40, 0],
      [-30, 30],
    ]) {
      expect(thickness([dot], x!, y!)!.size).toBeGreaterThan(98)
    }
  })

  it('is found from either side of the outline', () => {
    const ink = readInk([shapeOf(LEVEL)])
    for (const y of [300, 360]) {
      const size = measureFromSide(ink, on(100, y), on(700, y))?.size
      expect(size).toBe(60)
    }
  })
})

const FRAME = { advance: 1000 }

describe('the white', () => {
  const ink = readInk([
    shapeOf(box(100, 0, 50, 500), box(400, 0, 50, 500), box(100, 450, 350, 50)),
  ])

  it('is measured to the ink on both sides', () => {
    expect(measureGaps(ink, { x: 200, y: 200 }, FRAME)).toMatchObject({
      level: { size: 250, start: { x: 150 }, end: { x: 400 } },
      upright: null,
    })
    const rows = readInk([shapeOf(LEVEL, box(100, 500, 600, 60))])
    expect(measureGaps(rows, { x: 300, y: 400 }, FRAME).upright?.size).toBe(140)
  })

  it('ends at the frame beside the outermost ink', () => {
    expect(measureGaps(ink, { x: 20, y: 200 }, FRAME).level?.size).toBe(100)
    expect(measureGaps(ink, { x: 900, y: 200 }, FRAME).level?.size).toBe(550)
  })

  it('ends at the cell in a vertical column', () => {
    const column = { advance: 1000, cell: { top: 880, height: 1000 } }
    const rows = readInk([shapeOf(LEVEL)])
    expect(measureGaps(rows, { x: 300, y: 600 }, column).upright?.size).toBe(
      520
    )
    expect(measureGaps(rows, { x: 300, y: 0 }, column).upright?.size).toBe(420)
    expect(measureGaps(rows, { x: 300, y: 900 }, column).upright).toBeNull()
  })

  it('is nothing outside the frame or where no ink is beside it', () => {
    const nothing = { level: null, upright: null }
    expect(measureGaps(ink, { x: -20, y: 200 }, FRAME)).toEqual(nothing)
    expect(measureGaps(ink, { x: 200, y: 700 }, FRAME)).toEqual(nothing)
    expect(measureGaps([], { x: 200, y: 200 }, FRAME)).toEqual(nothing)
  })
})

it('crosses a corner once', () => {
  const diamond = shapeOf([on(0, 50), on(50, 0), on(100, 50), on(50, 100)])
  const pieces = crossInk(readInk([diamond]), { x: -10, y: 50 }, { x: 1, y: 0 })
  expect(pieces.map(({ size }) => size)).toEqual([100])
})

describe('passing over what a line misses', () => {
  const everything = { x: Infinity, y: Infinity }
  const readSlowly = (ink: Ink): Ink =>
    ink.map((contour) => ({
      ...contour,
      reach: everything,
      groups: contour.groups.map((group) => ({ ...group, reach: everything })),
    }))
  const round = (x: number, y: number, radius: number) =>
    Array.from({ length: 16 }, (_, index) => {
      const angle = (index * Math.PI) / 8
      const reach = index % 2 ? radius * 1.08 : radius
      return (index % 2 ? quad : on)(
        x + reach * Math.cos(angle),
        y + reach * Math.sin(angle)
      )
    })
  const ink = readInk([
    shapeOf(
      ...[0, 1, 2, 3, 4].map((row) =>
        turned(box(100, 100 + row * 150, 700, 40 + row * 12), row * 3)
      ),
      round(500, 450, 300),
      round(500, 450, 240).reverse()
    ),
    shapeOf(box(420, -50, 90, 950), box(60, 330, 820, 33)),
  ])
  const slow = readSlowly(ink)
  const points = Array.from({ length: 400 }, (_, index) => ({
    x: (index * 137.5) % 1000,
    y: ((index * 61.8) % 1000) - 50,
  }))

  it('changes no crossing', () => {
    points.forEach((point, index) => {
      const way = { x: Math.cos(index), y: Math.sin(index) }
      expect(crossInk(ink, point, way)).toEqual(crossInk(slow, point, way))
    })
  })

  it('changes no thickness', () => {
    const found = points.map((point) => measureThickness(ink, point))
    expect(found).toEqual(points.map((point) => measureThickness(slow, point)))
    expect(found.filter((stroke) => stroke?.way).length).toBeGreaterThan(50)
  })
})
