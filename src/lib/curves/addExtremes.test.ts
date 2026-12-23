import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { addExtremes } from '@/lib/curves/addExtremes'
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

const run = (...paths: PathData[]) =>
  addExtremes(paths.map((path) => readContour(path)!))?.contours.map(
    writeContour
  )

const arch = () =>
  makePath([on(0, 0), off(0, 200), off(300, 200), curve(300, 0)])

describe('addExtremes', () => {
  it('adds the highest point of a cubic arch and keeps its shape', () => {
    const path = arch()
    const [result] = run(path)!
    expect(listPoints(result!)).toEqual([
      [0, 0],
      [0, 100],
      [75, 150],
      [150, 150],
      [225, 150],
      [300, 100],
      [300, 0],
    ])
    expect(result!.nodes[3]).toMatchObject({
      kind: 'oncurve',
      segmentType: 'cubic',
      smooth: true,
    })
    expect(measureChange(path, result!)).toBeLessThan(0.75)
  })

  it('keeps the ids of the points and handles that were there', () => {
    const path = arch()
    const [result] = run(path)!
    const ids = result!.nodes.map(({ id }) => id)
    expect(path.nodes.every(({ id }) => ids.includes(id))).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('finds nothing more the second time', () => {
    const slanted = makePath([
      on(0, 0),
      off(-90, 210),
      off(333, 280),
      curve(300, 7),
    ])
    const [result] = run(slanted)!
    expect(result!.nodes.length).toBeGreaterThan(4)
    expect(run(result!)).toBeUndefined()
  })

  it('leaves a circle with its four extremes alone', () => {
    const circle = makePath([
      curve(100, 0),
      off(155, 0),
      off(200, 45),
      curve(200, 100),
      off(200, 155),
      off(155, 200),
      curve(100, 200),
      off(45, 200),
      off(0, 155),
      curve(0, 100),
      off(0, 45),
      off(45, 0),
    ])
    expect(run(circle)).toBeUndefined()
  })

  it('leaves out extremes next to a point or within rounding', () => {
    const nearlyLevel = makePath([
      on(0, 0),
      off(100, 1),
      off(200, 1),
      curve(300, 0),
    ])
    expect(run(nearlyLevel)).toBeUndefined()
    const nextToPoint = makePath([
      on(0, 0),
      off(-3, 3),
      off(60, 90),
      curve(200, 100),
    ])
    expect(run(nextToPoint)).toBeUndefined()
  })

  it('cuts a quadratic curve and gives each piece one handle', () => {
    const path = makePath([on(0, 0), off(100, 200), quad(200, 0)])
    const [result] = run(path)!
    expect(listPoints(result!)).toEqual([
      [0, 0],
      [50, 100],
      [100, 100],
      [150, 100],
      [200, 0],
    ])
    expect(result!.nodes[2]).toMatchObject({ segmentType: 'quadratic' })
  })

  it('keeps the shape of quadratic curves with implied points', () => {
    const path = makePath([
      on(0, 0),
      off(-60, 120),
      off(260, 240),
      quad(200, 0),
    ])
    const [result] = run(path)!
    expect(measureChange(path, result!)).toBeLessThan(0.75)
    expect(run(result!)).toBeUndefined()
  })

  it('works on a contour with nothing but handles', () => {
    const path = makePath([
      off(0, 0),
      off(210, 20),
      off(190, 200),
      off(-10, 180),
    ])
    const [result] = run(path)!
    expect(result!.nodes.some(({ kind }) => kind === 'oncurve')).toBe(true)
    expect(measureChange(path, result!)).toBeLessThan(0.75)
  })

  it('works on open paths and on the closing curve', () => {
    const open = makePath(
      [on(0, 0), off(0, 200), off(300, 200), curve(300, 0)],
      false
    )
    expect(listPoints(run(open)![0]!)).toHaveLength(7)
    const closing = makePath([
      curve(300, 0),
      on(0, 0),
      off(0, 200),
      off(300, 200),
    ])
    const [result] = run(closing)!
    expect(result!.nodes).toHaveLength(7)
    expect(measureChange(closing, result!)).toBeLessThan(0.75)
  })

  it('cuts every master, also where only one has an extreme', () => {
    const light = arch()
    const bold = makePath([
      on(0, 0),
      off(0, 50),
      off(100, 200),
      curve(300, 200),
    ])
    const [first, second] = run(light, bold)!
    expect(second!.nodes.map(({ kind }) => kind)).toEqual(
      first!.nodes.map(({ kind }) => kind)
    )
    expect(measureChange(bold, second!)).toBeLessThan(0.75)
  })

  it('keeps to the segments that it is given', () => {
    const path = makePath([
      on(0, 0),
      off(0, 200),
      off(300, 200),
      curve(300, 0),
      off(300, -200),
      off(0, -200),
      curve(0, 0),
    ])
    const [result] = addExtremes([readContour(path)!], (n) => n === 1)!.contours
    expect(result!.knots.map(({ y }) => y)).toEqual([0, 0, -150, 0])
  })

  it('does not turn a smooth point by rounding', () => {
    let count = 0
    for (let x = 1; x <= 12; x += 1) {
      for (let y = 4; y <= 40; y += 3) {
        const path = makePath([
          on(0, 0),
          off(-x, y),
          off(20, 60),
          curve(90, 90),
        ])
        const [result] = run(path) ?? []
        if (!result) continue
        count += 1
        const turnOf = ({ nodes: [from, to] }: PathData) =>
          (Math.atan2(to!.y - from!.y, to!.x - from!.x) * 180) / Math.PI
        expect(Math.abs(turnOf(path) - turnOf(result))).toBeLessThan(2.6)
      }
    }
    expect(count).toBeGreaterThan(20)
  })

  it('counts an extreme once, also when it needs a second point', () => {
    const path = makePath([
      on(0, 0),
      off(-60, 120),
      off(260, 240),
      quad(200, 0),
    ])
    const { added, contours } = addExtremes([readContour(path)!])!
    expect(contours[0]!.knots.length - 2).toBeGreaterThan(added)
  })
})
