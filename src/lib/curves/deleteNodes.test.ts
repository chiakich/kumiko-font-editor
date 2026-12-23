import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { splitAt } from '@/lib/curves/bezier'
import { readContour } from '@/lib/curves/contour'
import { deleteNodesKeepingShape } from '@/lib/curves/deleteNodes'
import {
  curve,
  listPoints,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'

const remove = (path: PathData, ...indices: number[]) =>
  deleteNodesKeepingShape(
    readContour(path)!,
    new Set(indices.map((index) => path.nodes[index]!.id))
  )

const cutCurve = () => {
  const [left, right] = splitAt(
    [
      { x: 0, y: 0 },
      { x: 0, y: 160 },
      { x: 120, y: 300 },
      { x: 300, y: 300 },
    ],
    0.5
  )
  return makePath([
    on(0, 0),
    ...left.slice(1, 3).map(({ x, y }) => off(x, y)),
    curve(left[3]!.x, left[3]!.y),
    ...right.slice(1, 3).map(({ x, y }) => off(x, y)),
    curve(300, 300),
    on(300, 0),
  ])
}

describe('deleteNodesKeepingShape', () => {
  it('fits one curve over the gap', () => {
    const path = cutCurve()
    const result = remove(path, 3)!
    expect(listPoints(result)).toEqual([
      [0, 0],
      [0, 160],
      [120, 300],
      [300, 300],
      [300, 0],
    ])
    expect(result.nodes[1]!.id).toBe(path.nodes[1]!.id)
    expect(result.nodes[2]!.id).toBe(path.nodes[5]!.id)
  })

  it('does the same when the handles are selected too', () => {
    expect(remove(cutCurve(), 2, 3, 4)!.nodes).toHaveLength(5)
  })

  it('stays a corner between lines', () => {
    const path = makePath([on(0, 0), on(100, 0), on(100, 100), on(0, 100)])
    expect(listPoints(remove(path, 1)!)).toEqual([
      [0, 0],
      [100, 100],
      [0, 100],
    ])
  })

  it('fits a curve over a line and a curve', () => {
    const path = makePath([
      on(0, 0),
      on(0, 50),
      off(0, 100),
      off(50, 150),
      curve(100, 150),
      on(100, 0),
    ])
    const result = remove(path, 1)!
    expect(result.nodes.map(({ kind }) => kind)).toEqual([
      'oncurve',
      'offcurve',
      'offcurve',
      'oncurve',
      'oncurve',
    ])
    expect(measureChange(path, result)).toBeLessThan(5)
  })

  it('turns a segment to a line when only its handles go', () => {
    const path = cutCurve()
    const result = remove(path, 1)!
    expect(listPoints(result).slice(0, 2)).toEqual([
      [0, 0],
      [path.nodes[3]!.x, path.nodes[3]!.y],
    ])
    expect(result.nodes[1]).toMatchObject({ segmentType: 'line' })
  })

  it('goes over the start of a closed contour', () => {
    const path = makePath([
      curve(300, 0),
      off(300, -100),
      off(200, -150),
      curve(150, -150),
      on(0, 0),
      off(0, 100),
      off(300, 100),
    ])
    const result = remove(path, 0)!
    expect(result.nodes.map(({ kind }) => kind)).toEqual([
      'oncurve',
      'oncurve',
      'offcurve',
      'offcurve',
    ])
    expect(result.nodes[0]).toMatchObject({ x: 150, segmentType: 'cubic' })
  })

  it('shortens an open path at its ends', () => {
    const path = makePath(
      [
        on(0, 0),
        off(0, 50),
        off(50, 100),
        curve(100, 100),
        off(150, 100),
        off(200, 50),
        curve(200, 0),
      ],
      false
    )
    expect(listPoints(remove(path, 6)!)).toEqual(listPoints(path).slice(0, 4))
    expect(listPoints(remove(path, 0)!)).toEqual(listPoints(path).slice(3))
  })

  it('leaves one point, or no path at all', () => {
    const path = makePath([on(0, 0), off(0, 50), off(50, 100), curve(100, 100)])
    expect(listPoints(remove(path, 3)!)).toEqual([[0, 0]])
    expect(remove(path, 0, 3)).toBeNull()
  })

  it('keeps quadratic curves quadratic', () => {
    const path = makePath([
      on(0, 0),
      off(0, 100),
      quad(60, 150),
      off(120, 200),
      quad(240, 200),
      on(240, 0),
    ])
    const result = remove(path, 2)!
    expect(listPoints(result)).toEqual([
      [0, 0],
      [0, 100],
      [120, 200],
      [240, 200],
      [240, 0],
    ])
    expect(result.nodes[3]).toMatchObject({ segmentType: 'quadratic' })
  })

  it('gives the same kinds of points whatever the shape', () => {
    const kindsOf = (path: PathData) =>
      remove(path, 3)!.nodes.map(({ kind }) => kind)
    const odd = cutCurve()
    odd.nodes = odd.nodes.map((node, index) =>
      index % 2 ? { ...node, x: node.x - 90, y: node.y + 70 } : node
    )
    expect(kindsOf(odd)).toEqual(kindsOf(cutCurve()))
  })

  it('finds good handles next to a very short curve', () => {
    const [w, h, r] = [500, 200, 10]
    const k = r * 0.45
    const path = makePath([
      on(r, 0),
      on(w - r, 0),
      off(w - k, 0),
      off(w, k),
      curve(w, r),
      on(w, h),
      on(r, h),
    ])
    const result = remove(path, 1)!
    expect(result.nodes).toHaveLength(6)
    expect(measureChange(path, result)).toBeLessThan(4.5)
  })

  it('is never worse than a straight line', () => {
    let seed = 11
    const random = (size: number) => {
      seed = (seed * 16807) % 2147483647
      return Math.round((seed / 2147483647) * size)
    }
    for (let round = 0; round < 60; round += 1) {
      const at = () => [random(300), random(300)] as const
      const open = makePath(
        [
          on(0, 0),
          off(...at()),
          off(...at()),
          curve(...at()),
          off(random(20), random(20)),
          off(...at()),
          curve(300, 300),
        ],
        false
      )
      const line = { ...open, nodes: [open.nodes[0]!, on(300, 300)] }
      expect(measureChange(open, remove(open, 3)!)).toBeLessThanOrEqual(
        measureChange(open, line) + 2
      )
    }
  })

  it('leaves the ends as they were', () => {
    const path = makePath([
      on(0, 0),
      off(0, 60),
      off(40, 100),
      curve(100, 100),
      on(400, 100),
      off(440, 100),
      off(470, 80),
      curve(480, 40),
    ])
    const result = remove(path, 3, 4)!
    expect(result.nodes[1]!.x).toBe(0)
    const [end, handle] = [result.nodes[3]!, result.nodes[2]!]
    const turn = Math.atan2(end.y - handle.y, end.x - handle.x)
    expect(Math.abs(turn - Math.atan2(-40, 10))).toBeLessThan(0.05)
  })

  it('follows a long quadratic run with handles alone', () => {
    const nodes = Array.from({ length: 6 }, (_, index) => {
      const at = (angle: number, radius: number) =>
        [
          Math.round(300 + Math.cos(angle) * radius),
          Math.round(300 + Math.sin(angle) * radius),
        ] as const
      const angle = (index * Math.PI) / 6
      const half = Math.PI / 12
      return index === 0
        ? [on(...at(0, 200))]
        : [
            off(...at(angle - half, 200 / Math.cos(half))),
            quad(...at(angle, 200)),
          ]
    }).flat()
    const path = makePath(nodes)
    const result = remove(path, 2, 4, 6, 8)!
    expect(result.nodes.map(({ kind }) => kind[1]).join('')).toBe('nffffn')
    expect(measureChange(path, result)).toBeLessThan(5)
  })

  it('keeps the handles beside a point that goes', () => {
    const path = makePath([
      on(0, 0),
      off(0, 100),
      off(50, 150),
      quad(100, 150),
      off(200, 150),
      off(250, 100),
      quad(250, 0),
    ])
    const result = remove(path, 3)!
    expect(measureChange(path, result)).toBeLessThan(2)
    expect(result.nodes.map(({ kind }) => kind[1]).join('')).toBe('nffffn')
  })

  it('makes no spike where the tip of a stroke goes', () => {
    const cubic = makePath([
      on(0, 0),
      on(300, 0),
      off(290, 200),
      off(240, 330),
      curve(150, 400),
      on(110, 380),
      off(200, 280),
      off(230, 150),
      curve(235, 60),
      on(100, 50),
    ])
    expect(measureChange(cubic, remove(cubic, 4, 5)!)).toBeLessThan(30)

    const quadratic = makePath([
      on(0, 0),
      on(300, 0),
      off(290, 260),
      quad(150, 400),
      on(110, 380),
      off(230, 230),
      quad(235, 60),
      on(100, 50),
    ])
    const result = remove(quadratic, 3, 4)!
    expect(measureChange(quadratic, result)).toBeLessThan(15)
    expect(result.nodes[5]).toMatchObject({ segmentType: 'quadratic' })
  })

  it('marks a smooth point that becomes a corner', () => {
    const path = makePath([
      curve(560, 600),
      on(600, 600),
      off(600, 560),
      off(600, 540),
      on(590, 500, 'cubic', true),
      off(550, 320),
      off(300, 60),
      curve(40, -60),
      on(30, -40),
      off(280, 90),
      off(500, 330),
      on(550, 500, 'cubic', true),
      off(555, 530),
      off(560, 560),
    ])
    const result = remove(path, 7, 8)!
    expect(measureChange(path, result)).toBeLessThan(60)
    expect(result.nodes[4]).toMatchObject({ x: 590, smooth: false })
    expect(remove(path, 7)!.nodes[4]).toMatchObject({ x: 590, smooth: true })
  })

  it('looks further from the first answer when that is not good', () => {
    const path = makePath(
      [
        on(0, 0),
        off(20, 130),
        off(99, 130),
        curve(60, 120),
        off(12, 107),
        off(20, 90),
        curve(300, 300),
      ],
      false
    )
    expect(measureChange(path, remove(path, 3)!)).toBeLessThan(8)
  })

  it.each([
    [200, 40],
    [100, 60],
  ])('does not run back where a side of %i meets a corner', (side, radius) => {
    const [near, far] = [Math.round(radius * 0.6), Math.round(radius * 0.3)]
    const right = side + radius
    const path = makePath([
      on(0, 0),
      on(side, 0),
      off(side + near, 0),
      quad(right - far + 2, far - 2),
      off(right, radius - near),
      quad(right, radius),
      on(right, 400),
      on(0, 400),
    ])
    const result = remove(path, 1, 3)!
    const places = result.nodes.slice(0, 5)
    expect(places.map(({ kind }) => kind[1]).join('')).toBe('nfffn')
    places.slice(1).forEach(({ x, y }, index) => {
      expect(x).toBeGreaterThanOrEqual(places[index]!.x)
      expect(y).toBeGreaterThanOrEqual(places[index]!.y)
    })
    expect(measureChange(path, result)).toBeLessThan(3)
  })

  it('puts points into a long quadratic run, the same way in all masters', () => {
    const ring = (width: number, height: number) => {
      const half = Math.PI / 16
      return makePath(
        Array.from({ length: 16 }, (_, index) => {
          const at = (angle: number, size: number) =>
            [
              Math.round(400 + Math.cos(angle) * width * size),
              Math.round(400 + Math.sin(angle) * height * size),
            ] as const
          const angle = 2 * half * index
          return [
            off(...at(angle - half, 1 / Math.cos(half))),
            quad(...at(angle, 1)),
          ]
        }).flat()
      )
    }
    const removeRun = (path: PathData) =>
      remove(path, ...Array.from({ length: 12 }, (_, index) => 2 * index + 5))!
    const kindsOf = ({ nodes }: PathData) =>
      nodes.map(({ kind }) => kind[1]).join('')
    const [light, bold] = [ring(300, 350), ring(380, 200)]
    const result = removeRun(light)
    const run = result.nodes.slice(4, -4)
    expect(kindsOf({ ...result, nodes: run })).toMatch(/^(f{2,4}n)+f{2,4}$/)
    expect(kindsOf(removeRun(bold))).toBe(kindsOf(result))
    expect(measureChange(light, result)).toBeLessThan(3)
    for (const node of run) {
      if (node.kind === 'oncurve') {
        expect(node).toMatchObject({ segmentType: 'quadratic', smooth: true })
      }
    }
  })
})
