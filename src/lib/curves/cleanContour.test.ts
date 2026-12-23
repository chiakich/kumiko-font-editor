import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { addExtremes } from '@/lib/curves/addExtremes'
import { splitAt, subtract, turnBetween, type Point } from '@/lib/curves/bezier'
import { cleanContours } from '@/lib/curves/cleanContour'
import { readContour, writeContour } from '@/lib/curves/contour'
import {
  curve,
  listPoints,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'

const clean = (...paths: PathData[]) =>
  cleanContours(paths.map((path) => readContour(path)!)).contours.map(
    writeContour
  )
const cleanOne = (path: PathData) => listPoints(clean(path)[0]!)

const kinks = (path: PathData) => {
  const { knots, segments } = readContour(path)!
  return new Map(
    knots.map((knot, index) => {
      const last = (index || knots.length) - 1
      const into = segments[last]!.handles.at(-1) ?? knots[last]!
      const out =
        segments[index]!.handles[0] ?? knots[(index + 1) % knots.length]!
      return [
        knot.id,
        turnBetween(subtract(knot, into), subtract(out, knot)),
      ] as const
    })
  )
}

const box = [on(0, 0), on(200, 0), on(200, 100), on(0, 100)]
const boxPoints = listPoints(makePath(box))

describe('cleanContours', () => {
  it('leaves what is needed alone', () => {
    expect(cleanOne(makePath(box))).toEqual(boxPoints)
    const triangle = [on(0, 0), on(200, 0), on(100, 1)]
    expect(cleanOne(makePath(triangle))).toHaveLength(3)
  })

  it('removes doubled points and keeps the start point', () => {
    const path = makePath([box[0]!, on(200, 0), ...box.slice(1), on(0, 0)])
    const [result] = clean(path)
    expect(listPoints(result!)).toEqual(boxPoints)
    expect(result!.nodes[0]!.id).toBe(box[0]!.id)
  })

  it('keeps the curve that leads to a doubled point', () => {
    const path = makePath([
      on(0, 0),
      off(0, 100),
      off(80, 200),
      curve(200, 200),
      on(200, 200),
      on(200, 0),
    ])
    const [result] = clean(path)
    expect(listPoints(result!)).toHaveLength(5)
    expect(result!.nodes[3]).toMatchObject({ segmentType: 'cubic' })
  })

  it('removes points and handles on straight lines', () => {
    const path = makePath([
      on(0, 0),
      off(30, 0),
      off(70, 0),
      curve(100, 0),
      on(150, 0),
      on(200, 0),
      off(200, 50),
      quad(200, 100),
      on(0, 100),
    ])
    const [result] = clean(path)
    expect(listPoints(result!)).toEqual(boxPoints)
    expect(result!.nodes[1]).toMatchObject({ segmentType: 'line' })
  })

  it('keeps corners, however flat, and points that turn back', () => {
    const corner = [on(0, 0), on(100, 3), on(200, 0), on(200, 100), on(0, 100)]
    expect(cleanOne(makePath(corner))).toHaveLength(5)
    const spike = [on(0, 0), on(300, 0), on(200, 0), on(200, 100), on(0, 100)]
    expect(cleanOne(makePath(spike))).toHaveLength(5)
  })

  it('does not flatten a slow bend one point at a time', () => {
    const bend = Array.from({ length: 21 }, (_, x) =>
      on(x * 20, Math.round((x * 20) ** 2 / 4000))
    )
    const path = makePath([...bend, on(400, 300), on(0, 300)])
    const [result] = clean(path)
    expect(result!.nodes.length).toBeLessThan(path.nodes.length)
    expect(measureChange(path, result!)).toBeLessThan(1)
  })

  it('keeps handles where a line would make a corner in a curve', () => {
    const path = makePath([
      on(0, 0),
      off(20, 60),
      off(40, 80),
      curve(60, 90),
      off(63, 91.4),
      off(68, 93.2),
      curve(71, 94),
      off(100, 101),
      off(150, 105),
      curve(200, 105),
      on(200, 0),
    ])
    const [result] = clean(path)
    const lines = result!.nodes.filter(
      (node) => node.kind === 'oncurve' && node.segmentType === 'line'
    )
    expect(lines).toHaveLength(2)
    expect(measureChange(path, result!)).toBeLessThan(1.05)
  })

  it('joins the pieces of a cut curve again', () => {
    const whole: Point[] = [
      { x: 0, y: 0 },
      { x: 0, y: 160 },
      { x: 120, y: 300 },
      { x: 300, y: 300 },
    ]
    const [left, right] = splitAt(whole, 0.4)
    const round = ({ x, y }: Point) => [Math.round(x), Math.round(y)] as const
    const path = makePath([
      on(0, 0),
      off(...round(left[1]!)),
      off(...round(left[2]!)),
      curve(...round(left[3]!)),
      off(...round(right[1]!)),
      off(...round(right[2]!)),
      curve(300, 300),
      on(300, 0),
    ])
    const [result] = clean(path)
    expect(result!.nodes).toHaveLength(5)
    expect(measureChange(path, result!)).toBeLessThan(1.05)
  })

  it('never removes extremes', () => {
    const path = makePath([
      curve(0, 0),
      off(0, 200),
      off(300, 200),
      curve(300, 0),
      off(250, -180),
      off(90, -240),
    ])
    const [withExtremes] = addExtremes([readContour(path)!])!.contours
    const { contours } = cleanContours([withExtremes!])
    expect(withExtremes!.knots).toHaveLength(4)
    expect(contours[0]!.knots).toHaveLength(4)
  })

  it('joins quadratic curves but adds no implied points', () => {
    const [left, right] = splitAt(
      [
        { x: 0, y: 0 },
        { x: 0, y: 200 },
        { x: 240, y: 200 },
      ],
      0.5
    )
    const path = makePath([
      on(0, 0),
      off(left[1]!.x, left[1]!.y),
      quad(left[2]!.x, left[2]!.y),
      off(right[1]!.x, right[1]!.y),
      quad(240, 200),
      on(240, 0),
    ])
    expect(cleanOne(path)).toEqual([
      [0, 0],
      [0, 200],
      [240, 200],
      [240, 0],
    ])
  })

  it('removes only what every master can do without', () => {
    const light = makePath([
      on(0, 0),
      on(50, 0),
      on(100, 0),
      on(200, 0),
      on(90, 90),
    ])
    const bold = makePath([
      on(0, 0),
      on(50, 0),
      on(100, 9),
      on(200, 0),
      on(90, 90),
    ])
    const [first, second] = clean(light, bold)
    expect(first!.nodes).toHaveLength(5)
    expect(second!.nodes).toHaveLength(5)
    const other = makePath([
      on(0, 0),
      on(80, 0),
      on(100, 0),
      on(200, 0),
      on(90, 90),
    ])
    expect(clean(light, other).map(({ nodes }) => nodes.length)).toEqual([3, 3])
  })

  it('keeps named points and the ends of an open path', () => {
    const named = { ...on(100, 0), name: 'top' }
    expect(cleanOne(makePath([on(0, 0), named, ...box.slice(1)]))).toHaveLength(
      5
    )
    const line = makePath([on(0, 0), on(50, 0), on(100, 0)], false)
    expect(cleanOne(line)).toEqual([
      [0, 0],
      [100, 0],
    ])
  })

  it('marks only points without a corner as smooth', () => {
    const path = makePath([
      on(0, 0),
      off(0, 100),
      off(100, 200),
      curve(200, 200),
      on(400, 200),
      off(420, 100),
      off(420, 50),
      curve(300, 0),
    ])
    const { contours, smoothed } = cleanContours([readContour(path)!])
    expect(smoothed).toBe(1)
    expect(contours[0]!.knots.map(({ smooth }) => Boolean(smooth))).toEqual([
      false,
      true,
      false,
      false,
    ])
  })

  it('changes no outline by more than about a unit', () => {
    let seed = 7
    const random = (size: number) => {
      seed = (seed * 16807) % 2147483647
      return Math.round((seed / 2147483647) * size)
    }
    for (let round = 0; round < 200; round += 1) {
      const nodes = Array.from({ length: 8 }, () => {
        const at = () => [random(300), random(300)] as const
        const kind = random(3)
        if (kind === 0) return [on(...at())]
        if (kind === 1) return [off(...at()), quad(...at())]
        return [off(...at()), off(...at()), curve(...at())]
      }).flat()
      const path = makePath(nodes)
      const [result] = clean(path)
      expect(measureChange(path, result!)).toBeLessThan(1.5)
    }
  })

  it('makes no corner of a round tip on a TrueType outline', () => {
    const path = makePath([
      on(0, 45),
      off(120, 45),
      quad(161, 34),
      off(200, 23),
      quad(200, 3),
      off(200, -12),
      quad(138, -40),
      off(76, -68),
      quad(7, -75),
    ])
    const before = kinks(path)
    const [result] = clean(path)
    for (const [id, turn] of kinks(result!)) {
      if (before.get(id)! < 2) expect(turn).toBeLessThan(3)
    }
  })

  it('makes no new corners in rounded outlines of any kind', () => {
    let seed = 5
    const random = (size: number) => {
      seed = (seed * 16807) % 2147483647
      return (seed / 2147483647) * size
    }
    for (let round = 0; round < 300; round += 1) {
      const isQuadratic = round % 2 === 0
      const count = 6 + Math.floor(random(8))
      const [width, height] = [10 + random(300), 10 + random(300)]
      const at = (angle: number, long: number) =>
        [
          Math.round(Math.cos(angle) * width - Math.sin(angle) * width * long),
          Math.round(
            Math.sin(angle) * height + Math.cos(angle) * height * long
          ),
        ] as const
      const step = (2 * Math.PI) / count
      const reach = isQuadratic
        ? Math.tan(step / 2)
        : (4 / 3) * Math.tan(step / 4)
      const nodes = Array.from({ length: count }, (_, index) => {
        const angle = index * step
        const handles = [
          off(...at(angle, reach)),
          off(...at(angle + step, -reach)),
        ]
        return [
          on(...at(angle, 0), isQuadratic ? 'quadratic' : 'cubic'),
          ...(isQuadratic ? handles.slice(0, 1) : handles),
        ]
      }).flat()
      const path = makePath(nodes)
      const before = kinks(path)
      const [result] = clean(path)
      for (const [id, turn] of kinks(result!)) {
        expect(turn).toBeLessThanOrEqual(Math.max(3.5, before.get(id)! + 0.01))
      }
    }
  })

  it('stays near the drawing after ten runs', () => {
    const bend = Array.from({ length: 41 }, (_, x) =>
      on(x * 10, Math.round((x * 10) ** 2 / 3000))
    )
    const path = makePath([...bend, on(400, 300), on(0, 300)])
    let result = path
    for (let run = 0; run < 10; run += 1) result = clean(result)[0]!
    expect(measureChange(path, result)).toBeLessThan(2.1)
  })

  it('removes only selected points and straightens selected curves', () => {
    const path = makePath([
      on(0, 0),
      on(50, 0),
      on(100, 0),
      off(130, 0),
      off(170, 0),
      curve(200, 0),
      off(200, 30),
      off(200, 70),
      curve(200, 100),
    ])
    const ids = path.nodes.map(({ id }) => id)
    const { contours } = cleanContours([readContour(path)!], {
      knotIds: new Set([ids[1]!]),
      startIds: new Set([ids[2]!]),
    })
    expect(listPoints(writeContour(contours[0]!))).toEqual([
      [0, 0],
      [100, 0],
      [200, 0],
      [200, 30],
      [200, 70],
      [200, 100],
    ])
  })
})
