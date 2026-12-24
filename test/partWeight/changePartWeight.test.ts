import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { listPoints, makePath, off, on, quad } from '@/lib/curves/testOutlines'
import {
  changePartWeight,
  factorOf,
} from '@/lib/components/partWeight/changePartWeight'
import { measurePartWeight } from '@/lib/components/partWeight/readWeight'
import { withHoles } from '@/lib/components/partWeight/holes'
import {
  findUsualWeight,
  measureSpacing,
  measureSpread,
  offerWeight,
  sampleWeight,
} from '@/lib/components/partWeight/usualWeight'

const bar = (
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
  isHole = false
): PathData => {
  const nodes = [on(xMin, yMin), on(xMax, yMin), on(xMax, yMax), on(xMin, yMax)]
  return makePath(isHole ? nodes.reverse() : nodes)
}

const shape = (points: Array<[number, number]>) =>
  makePath(points.map(([x, y]) => on(x, y)))

// A stroke that runs out into a foot with a slope at both sides.
const foot = () =>
  shape([
    [0, 0],
    [400, 0],
    [268, 60],
    [268, 300],
    [208, 300],
    [208, 60],
    [47, 60],
  ])

// 日: upright strokes of 60, level ones of 30.
const sun = () => [
  bar(100, 0, 500, 700),
  bar(160, 30, 440, 335, true),
  bar(160, 365, 440, 670, true),
]

// A level stroke whose round end runs into an upright one.
const roundJoint = () =>
  makePath([
    on(100, 0),
    on(200, 0),
    on(200, 370),
    off(207, 358),
    off(222, 350),
    { ...on(240, 350), segmentType: 'cubic' as const },
    on(700, 350),
    on(700, 450),
    on(240, 450),
    off(222, 450),
    off(207, 442),
    { ...on(200, 430), segmentType: 'cubic' as const },
    on(200, 800),
    on(100, 800),
  ])

// A dot that stands on a level stroke with a neck this wide.
const dotted = (neck: number) =>
  shape([
    [0, 0],
    [600, 0],
    [600, 60],
    [200 + neck, 60],
    [330, 200],
    [270, 220],
    [200, 60],
    [0, 60],
  ])

const turnAt = (path: PathData, index: number) => {
  const [before, at, after] = [index - 1, index, index + 1].map(
    (one) => path.nodes.at(one % path.nodes.length)!
  )
  const [into, out] = [
    Math.atan2(at!.y - before!.y, at!.x - before!.x),
    Math.atan2(after!.y - at!.y, after!.x - at!.x),
  ]
  return (
    (Math.abs(Math.atan2(Math.sin(out - into), Math.cos(out - into))) * 180) /
    Math.PI
  )
}

const boxOf = (paths: PathData[]) => {
  const points = paths.flatMap(listPoints)
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]!))
  return [
    Math.min(...xs!),
    Math.min(...ys!),
    Math.max(...xs!),
    Math.max(...ys!),
  ]
}
const idsOf = (paths: PathData[]) =>
  paths.map(({ id, nodes }) => [id, nodes.map((node) => node.id)])

describe('changePartWeight', () => {
  it('changes each direction by its own and keeps the box and the nodes', () => {
    const before = sun()
    expect(measurePartWeight(before)).toEqual({
      x: 60,
      y: 30,
      has: { x: true, y: true },
    })
    const { paths, issue } = changePartWeight(before, { x: 1.5, y: 0.8 })
    expect(issue).toBeNull()
    expect(measurePartWeight(paths)).toMatchObject({ x: 90, y: 24 })
    expect(boxOf(paths)).toEqual([100, 0, 500, 700])
    expect(idsOf(paths)).toEqual(idsOf(before))
    // The middle bar stays in the middle.
    expect(listPoints(paths[1]!)[0]![1]).toBe(338)
    expect(listPoints(paths[2]!)[3]![1]).toBe(362)
  })

  it('measures narrow parts by their strokes and not by their height', () => {
    const narrow = [
      bar(0, 0, 330, 660),
      bar(138, 110, 192, 275, true),
      bar(138, 385, 192, 550, true),
    ]
    expect(measurePartWeight(narrow)).toMatchObject({ x: 138, y: 110 })
  })

  it('grows a stroke on its own about its middle', () => {
    const { paths } = changePartWeight([bar(0, 100, 600, 140)], {
      x: 1,
      y: 1.5,
    })
    expect(boxOf(paths)).toEqual([0, 90, 600, 150])
  })

  it('takes contours that were drawn the wrong way round', () => {
    const [outer, ...holes] = sun()
    // The crossing strokes of 十, one of them the other way.
    const cross = [bar(270, 0, 330, 600), bar(0, 270, 600, 330, true)]
    const { paths, issue } = changePartWeight(cross, { x: 1.5, y: 1.5 })
    expect(issue).toBeNull()
    expect(measurePartWeight(paths)).toMatchObject({ x: 90, y: 90 })
    expect(boxOf(paths)).toEqual([0, 0, 600, 600])
    const turned = [outer!, ...holes].map((path) => ({
      ...path,
      nodes: [...path.nodes].reverse(),
    }))
    const other = changePartWeight(turned, { x: 1.5, y: 1 })
    expect(measurePartWeight(other.paths)).toMatchObject({ x: 90, y: 30 })
    expect(idsOf(other.paths)).toEqual(idsOf(turned))
  })

  it('keeps TrueType curves smooth, and those without points too', () => {
    const ring = (from: number, to: number, isHole: boolean) => {
      const nodes = [off(from, from), off(to, from), off(to, to), off(from, to)]
      return makePath(isHole ? nodes.reverse() : nodes)
    }
    const { paths, issue } = changePartWeight(
      [ring(0, 600, false), ring(60, 540, true)],
      { x: 1.4, y: 1.4 }
    )
    expect(issue).toBeNull()
    expect(boxOf(paths)).toEqual([0, 0, 600, 600])
    expect(paths[1]!.nodes.every(({ kind }) => kind === 'offcurve')).toBe(true)
    const hole = boxOf([paths[1]!])
    expect(hole[0]!).toBeGreaterThan(80)
    expect(hole[0]!).toBeLessThan(88)

    const bent = makePath([
      on(0, 0),
      on(500, 0),
      off(560, 0),
      quad(560, 60),
      on(560, 500),
      on(500, 500),
      on(500, 60),
      on(0, 60),
    ])
    const thicker = changePartWeight([bent], { x: 1.5, y: 1.5 })
    // The handle stays where the two tangents meet.
    const p = listPoints(thicker.paths[0]!)
    expect(p[2]).toEqual([p[3]![0], p[1]![1]])

    const thinner = changePartWeight([bent], { x: 0.5, y: 0.5 })
    expect(thinner.issue).toBeNull()
    expect(measurePartWeight(thinner.paths)).toMatchObject({ x: 30, y: 30 })
    const [, , corner] = listPoints(thinner.paths[0]!)
    expect(corner).toEqual([560, 0])
  })

  it('keeps the handle of a short quadratic curve between its ends', () => {
    const bar = makePath([
      on(0, 0),
      off(12, 5),
      quad(20, 6),
      on(300, 6),
      on(300, 46),
      on(20, 46),
      on(-10, 26),
    ])
    const { paths, issue } = changePartWeight([bar], { x: 0.6, y: 0.6 })
    expect(issue).toBeNull()
    const [start, handle, end] = paths[0]!.nodes
    expect(handle!.x).toBeGreaterThan(start!.x)
    expect(handle!.x).toBeLessThan(end!.x)
  })

  it('refuses a weight that fills the counters or breaks the strokes', () => {
    expect(changePartWeight(sun(), { x: 1, y: 12 }).issue).toBe('noRoom')
    expect(changePartWeight(sun(), { x: 4, y: 1 }).issue).toBe('noRoom')
  })

  // As imported from OpenType, where the last point is the first one again.
  const doubled = (path: PathData, at: number): PathData => {
    const nodes = [...path.nodes]
    nodes.splice(at, 0, { ...nodes[at % nodes.length]!, id: `${path.id}-twin` })
    return { ...path, nodes }
  }

  it.each([0, 2, 4])('moves two points at one place together (%i)', (at) => {
    const plain = sun()
    const twins = plain.map((path) => doubled(path, at))
    const factor = { x: 5 / 6, y: 1.5 }
    const wanted = changePartWeight(plain, factor)
    const { paths, issue } = changePartWeight(twins, factor)
    expect(issue).toBeNull()
    expect(paths.map(listPoints)).toEqual(
      wanted.paths.map((path) => listPoints(doubled(path, at)))
    )
  })

  it('keeps a curve that starts at such a point the same', () => {
    const bent = makePath([
      on(600, 700),
      on(540, 700),
      on(540, 184),
      off(540, 116),
      off(484, 60),
      { ...on(416, 60), segmentType: 'cubic' as const },
      on(0, 60),
      on(0, 0),
      on(416, 0),
      off(517, 0),
      off(600, 83),
      { ...on(600, 184), segmentType: 'cubic' as const },
    ])
    const factor = { x: 1.6, y: 1.6 }
    const [plain, twin] = [bent, doubled(bent, 12)].map(
      (path) => changePartWeight([path], factor).paths[0]!
    )
    expect(listPoints(twin!).slice(0, 12)).toEqual(listPoints(plain!))
  })

  it('keeps the length of a slanted stroke on its own', () => {
    // 60 thick and 200 long.
    const [u, v] = [
      { x: 0.8, y: 0.6 },
      { x: -0.6, y: 0.8 },
    ]
    const at = (along: number, across: number) =>
      on(
        Math.round(300 + u.x * along + v.x * across),
        Math.round(300 + u.y * along + v.y * across)
      )
    const dot = makePath([at(0, 0), at(200, 0), at(200, 60), at(0, 60)])
    expect(measurePartWeight([dot])).toMatchObject({
      x: expect.closeTo(60, 0),
      y: expect.closeTo(60, 0),
      has: { x: false, y: false },
    })
    const { paths, issue } = changePartWeight([dot], { x: 1.5, y: 1.5 })
    expect(issue).toBeNull()
    const [a, b, c] = listPoints(paths[0]!) as Array<[number, number]>
    const lengthOf = (from: [number, number], to: [number, number]) =>
      Math.hypot(to[0] - from[0], to[1] - from[1])
    expect(lengthOf(b!, c!)).toBeCloseTo(90, -0.5)
    expect(lengthOf(a!, b!)).toBeGreaterThan(180)
    expect(lengthOf(a!, b!)).toBeLessThan(203)
  })

  it('has no number for a direction without strokes', () => {
    const three = [0, 200, 400, 600].map((y) => bar(0, y, 390, y + 90))
    expect(measurePartWeight(three)).toEqual({
      x: 90,
      y: 90,
      has: { x: false, y: true },
    })
  })

  it('thickens a hairline by its own share', () => {
    const comb = [
      bar(0, 0, 80, 600),
      bar(300, 0, 320, 600),
      bar(600, 0, 680, 600),
    ]
    const { paths } = changePartWeight(comb, { x: 1.5, y: 1.5 })
    const widths = paths.map((path) => {
      const [xMin, , xMax] = boxOf([path])
      return xMax! - xMin!
    })
    expect(widths[0]).toBe(120)
    expect(widths[1]).toBeGreaterThanOrEqual(28)
    expect(widths[1]).toBeLessThanOrEqual(32)
  })

  // An L whose corners are round outside and inside.
  const bend = (radius: number) => {
    const k = Math.round(radius * 0.45)
    const inner = radius - 60
    const h = Math.round(inner * 0.45)
    return makePath([
      on(0, 0),
      on(600 - radius, 0),
      off(600 - k, 0),
      off(600, k),
      { ...on(600, radius), segmentType: 'cubic' as const },
      on(600, 700),
      on(540, 700),
      on(540, 60 + inner),
      off(540, 60 + h),
      off(540 - h, 60),
      { ...on(540 - inner, 60), segmentType: 'cubic' as const },
      on(0, 60),
    ])
  }

  it.each([0.5, 1.4])(
    'keeps lines straight where they run into a curve (%f)',
    (by) => {
      const { paths, issue } = changePartWeight([bend(120)], { x: by, y: by })
      expect(issue).toBeNull()
      const p = listPoints(paths[0]!)
      expect(p[0]![1]).toBe(p[1]![1])
      expect(p[4]![0]).toBe(p[5]![0])
      expect(p[6]![0]).toBe(p[7]![0])
      expect(p[10]![1]).toBe(p[11]![1])
      // The handles still lie on those lines.
      expect(p[2]![1]).toBe(p[1]![1])
      expect(p[3]![0]).toBe(p[4]![0])
      expect(boxOf(paths)).toEqual([0, 0, 600, 700])
      expect(p[4]![0]! - p[6]![0]!).toBe(60 * by)
    }
  )

  it('stops a small corner before it turns round', () => {
    // A foot as in a Song face, with a corner of 10 at one side.
    const foot = makePath([
      on(0, 60),
      on(0, 14),
      off(0, 4),
      off(4, 0),
      { ...on(10, 0), segmentType: 'cubic' as const },
      on(80, 22),
      on(80, 600),
      on(0, 600),
    ])
    const { paths, issue } = changePartWeight([foot, bar(300, 0, 380, 600)], {
      x: 0.6,
      y: 0.6,
    })
    expect(issue).toBeNull()
    const p = listPoints(paths[0]!)
    expect(p[4]![0]).toBeGreaterThan(p[1]![0]!)
    expect(p[4]![1]).toBeLessThan(p[1]![1]!)
    expect(p[1]![0]).toBe(p[7]![0])
  })

  it('does not stretch a sharp tip', () => {
    const tip = makePath([on(0, 0), on(60, 0), on(60, 400), on(35, 600)])
    const { paths } = changePartWeight([tip, bar(300, 0, 360, 600)], {
      x: 1.3,
      y: 1.3,
    })
    expect(boxOf(paths)).toEqual([0, 0, 360, 600])
    expect(boxOf([paths[0]!])[3]).toBeGreaterThan(590)
  })

  it('keeps a small step in order where two strokes join', () => {
    const joined = shape([
      [0, 0],
      [400, 0],
      [400, 40],
      [260, 40],
      [254, 50],
      [254, 400],
      [180, 400],
      [180, 42],
      [168, 40],
      [0, 40],
    ])
    const { paths, issue } = changePartWeight([joined, bar(0, 600, 400, 640)], {
      x: 1.3,
      y: 1.3,
    })
    expect(issue).toBeNull()
    const p = listPoints(paths[0]!)
    expect(p[8]![0]).toBeLessThan(p[7]![0]!)
  })

  it('keeps a level line level between a slope and an upright', () => {
    const { paths, issue } = changePartWeight([foot(), bar(0, 400, 400, 440)], {
      x: 0.6,
      y: 0.6,
    })
    expect(issue).toBeNull()
    const p = listPoints(paths[0]!)
    expect(p[0]![1]).toBe(p[1]![1])
    expect(p[5]![1]).toBe(p[6]![1])
    expect(p[2]![0]).toBe(p[3]![0])
  })

  it('refuses a result with lines that lean', () => {
    const parts = [foot(), bar(0, 400, 400, 440)]
    expect(changePartWeight(parts, { x: 2.2, y: 2.2 }).issue).toBe('distorted')
  })

  it('refuses a result that misses the weight', () => {
    const round = makePath([
      quad(55, 0),
      on(345, 0),
      off(400, 0),
      quad(400, 55),
      on(400, 345),
      off(400, 400),
      quad(345, 400),
      on(55, 400),
      off(0, 400),
      quad(0, 345),
      on(0, 55),
      off(0, 0),
    ])
    const parts = [round, bar(62, 40, 330, 360, true)]
    expect(changePartWeight(parts, { x: 1.3, y: 1.3 }).issue).toBe('noRoom')
  })

  it('refuses to let a notch come out of its stroke', () => {
    const notched = shape([
      [0, 0],
      [400, 0],
      [400, 60],
      [309, 60],
      [257, 26],
      [200, 60],
      [0, 60],
    ])
    const parts = [notched, bar(170, 60, 230, 400)]
    expect(changePartWeight(parts, { x: 0.3, y: 0.3 }).issue).toBe('noRoom')
  })

  it('moves the tiny steps of a traced line along with it', () => {
    const traced = shape([
      [0, 0],
      [145, 0],
      [146, 0],
      [146, 1],
      [147, 1],
      [400, 1],
      [400, 40],
      [0, 40],
    ])
    const parts = [traced, bar(180, 200, 240, 400), bar(0, 400, 400, 440)]
    for (const by of [1.3, 2.2]) {
      const { paths } = changePartWeight(parts, { x: by, y: by })
      const steps = listPoints(paths[0]!).slice(1, 5)
      expect(steps.map(([, y]) => y)).toEqual([0, 0, 1, 1])
      expect(steps[3]![0]! - steps[0]![0]!).toBeLessThanOrEqual(2)
    }
  })

  it('keeps a quadratic curve smooth where it runs into a slope', () => {
    const bent = makePath([
      on(0, 0),
      on(200, 0),
      off(260, 0),
      quad(302, 42),
      on(402, 142),
      on(374, 170),
      on(274, 70),
      off(245, 41),
      quad(200, 41),
      on(0, 41),
    ])
    const parts = [bent, bar(0, 41, 41, 400)]
    for (const factor of [
      { x: 1.6, y: 1 },
      { x: 1, y: 1.6 },
    ]) {
      const { paths, issue } = changePartWeight(parts, factor)
      expect([null, 'tight']).toContain(issue)
      const p = listPoints(paths[0]!)
      const slopeOf = (from: number, to: number) =>
        (p[to]![1]! - p[from]![1]!) / (p[to]![0]! - p[from]![0]!)
      expect(p[2]![1]).toBe(p[1]![1])
      expect(Math.abs(slopeOf(2, 3) - slopeOf(3, 4))).toBeLessThan(0.05)
    }
  })

  it('refuses strokes of many weights and tells of narrow gaps', () => {
    const wedge = (left: number) =>
      makePath([
        on(left, 0),
        on(left + 8, 0),
        on(left + 160, 700),
        on(left, 700),
      ])
    const wedges = [wedge(0), wedge(300), wedge(600)]
    expect(changePartWeight(wedges, { x: 1.8, y: 1.8 }).issue).toBe('uneven')

    const near = [
      bar(0, 0, 60, 600),
      bar(90, 0, 150, 600),
      bar(400, 0, 460, 600),
    ]
    expect(changePartWeight(near, { x: 1.33, y: 1 }).issue).toBe('tight')
    expect(changePartWeight(near, { x: 1.1, y: 1 }).issue).toBeNull()
  })

  it.each([
    [0.85, 48],
    [0.7, 34],
    [0.5, 20],
  ])(
    'moves a round end along with the stroke it runs into (%f)',
    (by, neck) => {
      const factor = { x: by, y: by }
      const { paths, issue } = changePartWeight([roundJoint()], factor)
      expect(issue).toBeNull()
      const p = listPoints(paths[0]!)
      // It was 60 before.
      expect(p[11]![1]! - p[2]![1]!).toBe(neck)
      expect(p[2]![0]).toBe(p[1]![0])
      // Still round.
      expect(p[2]![1]!).toBeGreaterThan(p[5]![1]! + 10)
    }
  )

  it.each([1.15, 1.3])('makes round ends thicker without a tip (%f)', (by) => {
    // A level stroke whose round end runs into a slanted one.
    const joint = (left: number, top: number, lower: ReturnType<typeof on>[]) =>
      makePath([
        on(100, 0),
        on(200, 0),
        ...lower,
        on(700, 350),
        on(700, 450),
        on(left + 80, 450),
        off(left + 30, 450),
        quad(left + 15, 430),
        off(left + 5, 415),
        quad(left, 414),
        on(top, 800),
        on(top - 100, 800),
      ])
    const parts = [
      joint(160, 160, [
        on(172, 300),
        off(184, 300),
        quad(203, 316),
        off(221, 326),
        quad(258, 350),
      ]),
      joint(210, 225, [
        on(207, 300),
        off(219, 300),
        quad(238, 316),
        off(256, 326),
        quad(293, 350),
      ]),
    ]
    for (const part of parts) {
      expect(changePartWeight([part], { x: by, y: by }).issue).toBeNull()
    }
  })

  it('leaves one direction as it is while the other changes', () => {
    // 古 of four contours that overlap.
    const old = [
      bar(305, 613, 641, 658),
      bar(445, 452, 501, 805),
      bar(349, 100, 597, 452),
      bar(405, 145, 541, 408, true),
    ]
    const placesOf = (paths: PathData[], axis: 'x' | 'y') =>
      paths.map(({ nodes }) => nodes.map((node) => node[axis]))
    for (const by of [0.36, 0.55, 0.75, 1.2, 1.7]) {
      const upright = changePartWeight(old, { x: by, y: 1 })
      expect(measurePartWeight(upright.paths)!.x).toBeCloseTo(56 * by, -0.5)
      expect(placesOf(upright.paths, 'y')).toEqual(placesOf(old, 'y'))
      const level = changePartWeight(old, { x: 1, y: by })
      expect(measurePartWeight(level.paths)!.y).toBeCloseTo(45 * by, -0.5)
      expect(placesOf(level.paths, 'x')).toEqual(placesOf(old, 'x'))
    }
  })

  it('does not take short level strokes for one wide upright', () => {
    const king = shape([
      [0, 0],
      [231, 0],
      [231, 76],
      [157, 76],
      [157, 131],
      [231, 131],
      [231, 207],
      [157, 207],
      [157, 262],
      [231, 262],
      [231, 338],
      [0, 338],
      [0, 262],
      [73, 262],
      [73, 207],
      [0, 207],
      [0, 131],
      [73, 131],
      [73, 76],
      [0, 76],
    ])
    expect(measurePartWeight([king])).toMatchObject({ x: 84, y: 76 })
    for (const by of [0.7, 1.3]) {
      const { paths, issue } = changePartWeight([king], { x: by, y: by })
      expect(issue).toBeNull()
      expect(boxOf(paths)).toEqual(boxOf([king]))
    }
  })

  it('tells of joints that get thin and refuses to cross them', () => {
    const half = { x: 0.5, y: 0.5 }
    expect(changePartWeight([dotted(40)], half).issue).toBeNull()
    expect(changePartWeight([dotted(30)], half).issue).toBe('loose')
    const parts = [dotted(30), bar(0, 400, 600, 460), bar(270, 460, 330, 700)]
    expect(changePartWeight(parts, half).issue).toBe('noRoom')
  })

  it('tells of strokes that come apart', () => {
    const lap = [
      bar(0, 0, 60, 600),
      bar(55, 300, 400, 360),
      bar(400, 0, 460, 600),
    ]
    expect(changePartWeight(lap, { x: 0.9, y: 0.9 }).issue).toBe('loose')
    expect(changePartWeight(lap, { x: 1.1, y: 1.1 }).issue).toBeNull()
  })

  it('tells of a tip that newly touches the next stroke', () => {
    const issueOf = (gap: number, by: number) => {
      const dot = shape([
        [250, 60 + gap],
        [380, 200],
        [336, 241],
        [206, 101 + gap],
      ])
      const parts = [bar(0, 0, 600, 60), dot, bar(270, 400, 330, 700)]
      return changePartWeight(parts, { x: by, y: by }).issue
    }
    expect(issueOf(12, 1.1)).toBeNull()
    // Now without a gap, but not over each other either.
    expect(issueOf(12, 1.15)).toBe('tight')
    expect(issueOf(12, 1.2)).toBe('tight')
    // It touched before.
    expect(issueOf(0, 1.1)).toBeNull()
  })

  it('refuses to fill the gap between two strokes', () => {
    const near = [
      bar(0, 0, 60, 600),
      bar(90, 0, 150, 600),
      bar(400, 0, 460, 600),
    ]
    expect(changePartWeight(near, { x: 1.45, y: 1 }).issue).toBe('noRoom')
  })

  it('refuses a result with a new spike', () => {
    const roof = shape([
      [40, 0],
      [93, 73],
      [146, 0],
      [186, 0],
      [93, 161],
      [0, 0],
    ])
    const parts = [
      roof,
      bar(0, -300, 186, -260),
      bar(73, -260, 113, -100),
      bar(0, 191, 186, 231),
    ]
    expect(changePartWeight(parts, { x: 1.6, y: 1.6 }).issue).toBe('distorted')
  })

  it('takes the try that has no new tip', () => {
    const notched = shape([
      [0, 0],
      [400, 0],
      [400, 60],
      [235, 60],
      [186, 37],
      [200, 60],
      [0, 60],
    ])
    const { paths } = changePartWeight([notched, bar(170, 60, 230, 400)], {
      x: 1.6,
      y: 1.6,
    })
    expect(turnAt(paths[0]!, 5)).toBeLessThan(124)
  })

  it('looks for the corner where two sides meet', () => {
    const slope = shape([
      [0, 0],
      [400, 0],
      [262, 60],
      [262, 300],
      [202, 300],
      [202, 60],
      [59, 60],
    ])
    const parts = [slope, bar(0, 400, 400, 440)]
    expect(changePartWeight(parts, { x: 0.6, y: 0.6 }).issue).toBeNull()
  })

  it('says that strokes vary in weight only when they do', () => {
    const thin = { x: 0.1, y: 0.1 }
    expect(changePartWeight([foot()], thin).issue).toBe('distorted')
  })

  it('has no room for a stroke as wide as the part', () => {
    expect(changePartWeight(sun(), { x: 80, y: 1 }).issue).toBe('noRoom')
    expect(changePartWeight([bar(0, 0, 60, 600)], { x: 80, y: 80 }).issue).toBe(
      'noRoom'
    )
  })

  it('lets a direction without strokes follow the other one', () => {
    const weight = { x: 60, y: 50, has: { x: true, y: false } }
    expect(factorOf(weight, { x: 90 })).toEqual({ x: 1.5, y: 1.5 })
    const both = { ...weight, has: { x: true, y: true } }
    expect(factorOf(both, { x: 90 })).toEqual({ x: 1.5, y: 1 })
  })
})

it('takes the holes along, but nothing that lies in them or crosses', () => {
  const [outer, hole, island, islandHole, crossing] = [
    bar(0, 0, 600, 600),
    bar(50, 50, 550, 550, true),
    bar(200, 200, 400, 400),
    bar(250, 250, 350, 350, true),
    bar(-50, 20, 650, 40, true),
  ]
  const paths = [outer!, hole!, island!, islandHole!, crossing!]
  const pick = (path: PathData) =>
    [...withHoles(paths, new Set([path.id]))].map((id) =>
      paths.findIndex((one) => one.id === id)
    )
  expect(pick(outer!)).toEqual([0, 1])
  expect(pick(islandHole!)).toEqual([2, 3])
  expect(pick(crossing!)).toEqual([4])
})

describe('the weight of the font', () => {
  // As many level strokes as wanted, thinner the more there are.
  const ladder = (rungs: number) => {
    const size = 200 / rungs
    return Array.from({ length: rungs }, (_, index) => {
      const at = (600 / (rungs - 1)) * index
      return bar(0, at - size / 2, 600, at + size / 2)
    }).concat(bar(300 - size / 2, 0, 300 + size / 2, 600))
  }

  it('comes from characters as dense, however heavy the part is', () => {
    const samples = [3, 4, 5, 6, 7, 8].flatMap((rungs) =>
      Array.from({ length: 8 }, () => sampleWeight(ladder(rungs))!)
    )
    const spacing = measureSpacing(ladder(8))!
    expect(findUsualWeight(samples, spacing)!.y).toBeCloseTo(25, 0)
    expect(findUsualWeight(samples, measureSpacing(ladder(3))!)!.y).toBeCloseTo(
      67,
      0
    )
    expect(findUsualWeight(samples.slice(0, 3), spacing)).toBeNull()
  })

  it('says nothing for too few characters as dense as the part', () => {
    const open = Array.from({ length: 8 }, () => sampleWeight(ladder(3))!)
    const dense = measureSpacing(ladder(8))!
    expect(findUsualWeight(open, dense)).toBeNull()
    const close = Array.from({ length: 3 }, () => sampleWeight(ladder(8))!)
    expect(findUsualWeight([...open, ...close], dense)).toBeNull()
    expect(findUsualWeight([...open, ...close, close[0]!], dense)).toEqual({
      x: 25,
      y: 25,
    })
  })

  it('is measured only from characters with strokes in both directions', () => {
    expect(sampleWeight([bar(0, 0, 600, 40), bar(0, 300, 600, 340)])).toBeNull()
  })

  it('is offered only when both directions are clearly off the same way', () => {
    const weight = { x: 60, y: 40, has: { x: true, y: true } }
    expect(offerWeight(weight, { x: 65, y: 39 }, 'font')).toEqual({
      kind: 'close',
    })
    expect(offerWeight(weight, { x: 80, y: 40 }, 'font')).toBeNull()
    expect(offerWeight(weight, { x: 80, y: 32 }, 'font')).toBeNull()
    expect(offerWeight(weight, { x: 80, y: 47 }, 'font')).toBeNull()
    const usual = { x: 80.4, y: 49 }
    const offer = { kind: 'change', target: { x: 80, y: 49 } }
    expect(offerWeight(weight, usual, 'font')).toEqual(offer)
    // The strokes of one character tell less.
    expect(offerWeight(weight, usual, 'character')).toBeNull()
    expect(offerWeight(weight, { x: 200, y: 100 }, 'font')).toBeNull()
    const single = { ...weight, has: { x: false, y: true } }
    expect(offerWeight(single, usual, 'font')).toBeNull()
  })

  it('is not offered to parts as far off as finished ones are', () => {
    const finished = (weights: number[]) =>
      weights.map((size) => ({
        weight: { x: 60, y: 40 },
        spacing: 200,
        parts: [{ x: 60 * size, y: 40 * size }],
      }))
    const even = measureSpread(finished([1, 1.02, 1, 0.98, 1, 1.03]))!
    const uneven = measureSpread(finished([1, 1.4, 0.7, 1.4, 0.7, 1.3]))!
    const light = { x: 45, y: 30, has: { x: true, y: true } }
    const usual = { x: 60, y: 40 }
    expect(offerWeight(light, usual, 'font', even)?.kind).toBe('change')
    expect(offerWeight(light, usual, 'font', uneven)).toBeNull()
    expect(measureSpread(finished([1, 1, 1, 1]))).toBeNull()
    // Only the middle one has enough others that are about as dense.
    const mixed = finished([1, 1, 1, 1, 1]).map((one, index) => ({
      ...one,
      spacing: [160, 165, 200, 245, 250][index]!,
    }))
    expect(measureSpread(mixed)).toBeNull()
  })

  it('knows the weight of each shape of a finished character', () => {
    const beside = sun().map((path) => ({
      ...path,
      id: `${path.id}-2`,
      nodes: path.nodes.map((node) => ({ ...node, x: node.x * 2 + 600 })),
    }))
    const { parts } = sampleWeight([...sun(), ...beside])!
    expect(parts).toMatchObject([
      { x: 60, y: 30 },
      { x: 120, y: 30 },
    ])
    // Strokes that are all separate have only one weight.
    expect(sampleWeight(ladder(4))!.parts).toHaveLength(1)
  })
})
