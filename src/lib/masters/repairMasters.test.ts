import { describe, expect, it } from 'vitest'
import type { GlyphLayerData, PathData, PathNode } from '@/domain'
import { reverseNodes } from '@/domain/glyphGeometry'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import {
  curve,
  listPoints,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'
import { alignPathsTo, planMasterRepair } from '@/lib/masters/repairMasters'

const makeLayer = (id: string, paths: PathData[]): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

const box = (x0: number, y0: number, x1: number, y1: number) => [
  on(x0, y0),
  on(x1, y0),
  on(x1, y1),
  on(x0, y1),
]
const makeBox = (...corners: Parameters<typeof box>) =>
  makePath(box(...corners))
const hole = (...corners: Parameters<typeof box>) =>
  makePath(reverseNodes(box(...corners), true))
const turn = (path: PathData, start: number): PathData => ({
  ...path,
  nodes: [...path.nodes.slice(start), ...path.nodes.slice(0, start)],
})
const reversed = (path: PathData): PathData => ({
  ...path,
  nodes: reverseNodes(path.nodes, path.closed),
})

const readFilled = (paths: PathData[]) => {
  let filled = ''
  for (let y = -80.5; y < 1200; y += 24) {
    for (let x = -80.5; x < 1200; x += 24) {
      let winding = 0
      for (const path of paths) {
        const points = listPoints(path)
        points.forEach(([x0, y0], index) => {
          const [x1, y1] = points[(index + 1) % points.length]!
          if (y0! > y === y1! > y) return
          const at = x0! + ((y - y0!) * (x1! - x0!)) / (y1! - y0!)
          if (at > x) winding += y1! > y0! ? 1 : -1
        })
      }
      filled += winding === 0 ? '.' : '#'
    }
  }
  return filled
}

const repair = (...masters: PathData[][]) => {
  const layers = masters.map((paths, index) => makeLayer(`m${index}`, paths))
  const plan = planMasterRepair(layers)
  const after = layers.map((layer) => ({
    ...layer,
    paths: plan?.paths[layer.id] ?? layer.paths,
  }))
  return { plan, after, paths: after.map(({ paths }) => paths) }
}

const top = [100, 700, 900, 740] as const
const bottom = [50, 100, 950, 150] as const
const boldTop = [90, 660, 910, 780] as const
const boldBottom = [40, 50, 960, 200] as const

describe('planMasterRepair', () => {
  it('leaves masters alone that belong together', () => {
    // The inside of a thin stroke is nearer to the outside of the heavy one.
    const light = [makeBox(100, 0, 900, 800), hole(130, 30, 870, 770)]
    const bold = [makeBox(80, -20, 920, 820), hole(240, 140, 760, 660)]
    expect(repair(light, bold).plan).toBeNull()
    expect(repair([makeBox(...top)], [makeBox(...boldTop)]).plan).toBeNull()
  })

  it('finds swapped contours, though they interpolate', () => {
    const [one, two] = [makeBox(...boldTop), makeBox(...boldBottom)]
    const { plan, paths } = repair(
      [makeBox(...top), makeBox(...bottom)],
      [two, one]
    )
    expect(plan).toMatchObject({
      kind: 'align',
      changes: [{ layerId: 'm1', hasNewOrder: true, starts: 0 }],
    })
    expect(paths[1]).toEqual([one, two])
    expect(plan!.paths).not.toHaveProperty('m0')
  })

  it('follows the start point and direction of the default master', () => {
    const own = makeBox(...boldTop)
    const { plan, paths } = repair(
      [makeBox(...top), makeBox(...bottom)],
      [turn(own, 2), reversed(makeBox(...boldBottom))]
    )
    expect(plan!.changes).toEqual([
      expect.objectContaining({ layerId: 'm1', directions: 1, starts: 2 }),
    ])
    expect(listPoints(paths[1]![0]!)).toEqual(listPoints(own))
    expect(listPoints(paths[1]![1]!)).toEqual(
      listPoints(makeBox(...boldBottom))
    )
  })

  it('does not follow a direction that would fill a counter', () => {
    const wrong = [makeBox(100, 0, 900, 800), makeBox(130, 30, 870, 770)]
    const right = [makeBox(80, -20, 920, 820), hole(140, 40, 860, 760)]
    expect(repair(wrong, right).plan).toBeNull()
  })

  it('never takes an outline for a counter', () => {
    const light = [makeBox(80, 0, 880, 800), hole(120, 40, 840, 760)]
    const bold = [hole(220, 140, 740, 660), makeBox(0, -80, 960, 880)]
    expect(repair(light, bold).plan).toBeNull()
    expect(alignPathsTo(makeLayer('a', light), makeLayer('b', bold))).toBeNull()
  })

  it('never changes what is filled', () => {
    let seed = 7
    const random = (from: number, to: number) => {
      seed = (seed * 48271) % 2147483647
      return from + (seed % (to - from))
    }
    let [repaired, aligned] = [0, 0]
    for (let round = 0; round < 100; round += 1) {
      const outlines = Array.from({ length: random(1, 5) }, () => {
        const [x, y] = [random(0, 700), random(0, 700)]
        const [width, height] = [random(150, 400), random(150, 400)]
        const inset = random(20, 70)
        const outer = [x, y, x + width, y + height] as const
        const inner = [
          x + inset,
          y + inset,
          x + width - inset,
          y + height - inset,
        ] as const
        return random(0, 2) ? [outer, inner] : [outer]
      })
      const draw = (spread: number) => {
        const near = () => random(-spread, spread + 1)
        const paths = outlines.flatMap((boxes) =>
          boxes.map(([x0, y0, x1, y1], index) => {
            const nodes = box(
              x0 + near(),
              y0 + near(),
              x1 + near(),
              y1 + near()
            )
            const path = makePath(nodes)
            const turned = (index === 1) !== (random(0, 6) === 0)
            return turn(turned ? reversed(path) : path, random(0, 4))
          })
        )
        return paths.toSorted(() => random(0, 3) - 1)
      }
      const masters = [draw(3), draw(30), draw(60)]
      const layers = masters.map((paths, at) => makeLayer(`m${at}`, paths))
      const { plan, paths } = repair(...masters)
      if (plan?.kind === 'align') {
        repaired += 1
        paths.forEach((after, at) =>
          expect(readFilled(after)).toBe(readFilled(masters[at]!))
        )
      }
      // As the result of a union would be, in an order of its own.
      const result = alignPathsTo(layers[0]!, layers[1]!)
      if (result) {
        aligned += 1
        expect(readFilled(result)).toBe(readFilled(masters[1]!))
      }
    }
    expect(repaired).toBeGreaterThan(30)
    expect(aligned).toBeGreaterThan(5)
  })

  it('adds points that are missing, in whichever master', () => {
    const light = makePath([
      on(100, 700),
      on(500, 700),
      on(900, 700),
      on(900, 740),
      on(100, 740),
    ])
    const { plan, after, paths } = repair(
      [light, makeBox(...bottom)],
      [
        makeBox(...boldTop),
        turn(makePath([...box(...boldBottom), on(40, 125)]), 1),
      ]
    )
    expect(plan!.changes).toEqual([
      expect.objectContaining({ layerId: 'm0', added: 1 }),
      expect.objectContaining({ layerId: 'm1', added: 1, starts: 1 }),
    ])
    expect(listPoints(paths[1]![0]!)[1]).toEqual([500, 660])
    expect(haveCompatiblePaths(after[0]!, after[1]!)).toBe(true)
    expect(measureChange(makeBox(...bottom), paths[0]![1]!)).toBeLessThan(1)
  })

  it('sees past a point that was pulled out of a thin stroke', () => {
    const light = makePath([
      on(80, 360),
      on(500, 350),
      on(920, 360),
      on(920, 400),
      on(80, 400),
    ])
    const own = turn(makeBox(80, 305, 920, 455), 2)
    const { plan, after } = repair([light], [own])
    expect(plan!.changes).toEqual([
      expect.objectContaining({ layerId: 'm1', added: 1, starts: 1 }),
    ])
    expect(listPoints(after[1]!.paths[0]!).slice(0, 3)).toEqual([
      [80, 305],
      [500, 305],
      [920, 305],
    ])
  })

  it('cuts curves and turns lines into curves without a change of shape', () => {
    const arch = (nodes: PathNode[]) => makePath(nodes)
    const light = arch([
      on(0, 0),
      off(0, 100),
      off(60, 200),
      curve(150, 200),
      off(240, 200),
      off(300, 100),
      curve(300, 0),
    ])
    const own = arch([on(0, 0), off(0, 240), off(320, 240), curve(320, 0)])
    const { after, plan } = repair([light], [own])
    expect(plan!.changes).toEqual([
      expect.objectContaining({ layerId: 'm1', added: 1 }),
    ])
    expect(haveCompatiblePaths(after[0]!, after[1]!)).toBe(true)
    expect(measureChange(own, after[1]!.paths[0]!)).toBeLessThan(1.5)

    const round = arch([
      on(0, 0),
      on(100, 0),
      off(110, 30),
      off(110, 70),
      curve(100, 100),
      on(0, 100),
    ])
    const straight = makeBox(0, 0, 140, 100)
    const met = repair([round], [straight])
    expect(met.plan!.changes[0]).toMatchObject({ layerId: 'm1', curved: 1 })
    expect(haveCompatiblePaths(met.after[0]!, met.after[1]!)).toBe(true)
    expect(measureChange(straight, met.paths[1]![0]!)).toBeLessThan(0.6)
  })

  it('does not guess', () => {
    const own = makePath([on(0, 0), off(50, 90), quad(100, 0)])
    const cubic = makePath([on(0, 0), off(0, 90), off(100, 90), curve(100, 0)])
    expect(repair([own], [cubic]).plan).toBeNull()
    // Two points for one corner.
    const corner = makeBox(0, 0, 100, 100)
    const cut = makePath([
      on(0, 0),
      on(70, 0),
      on(100, 30),
      on(100, 100),
      on(0, 100),
    ])
    expect(repair([corner], [cut]).plan).toBeNull()
  })

  it('begins with a handle where the default master does', () => {
    const nodes = [on(0, 0), off(0, 90), off(100, 90), curve(100, 0)]
    const closing = (extra: PathNode[]) =>
      makePath([...nodes, off(100, -90), off(0, -90), ...extra])
    const light = turn(closing([]), 4)
    const { after } = repair([light], [closing([])])
    expect(haveCompatiblePaths(after[0]!, after[1]!)).toBe(true)
    expect(after[1]!.paths[0]!.nodes[0]!.kind).toBe('offcurve')
  })

  it('copies a contour that one master lacks to its place', () => {
    const dot = { ...makeBox(400, 400, 500, 500), identifier: 'x' }
    const [one, two] = [makeBox(...boldTop), makeBox(...boldBottom)]
    const { plan, paths } = repair(
      [makeBox(...top), dot, makeBox(...bottom)],
      [one, two],
      []
    )
    expect(plan!.kind).toBe('copy')
    expect(plan!.changes.map(({ copied }) => copied)).toEqual([1, 3])
    expect(paths[1]![0]).toBe(one)
    expect(paths[1]![2]).toBe(two)
    expect(listPoints(paths[1]![1]!)).toEqual(listPoints(dot))
    expect(paths[1]![1]!.id).not.toBe(dot.id)
    expect(paths[1]![1]!.identifier).toBeUndefined()
  })
})

it('puts paths in the order of others only when all is clear', () => {
  const base = makeLayer('a', [makeBox(...top), makeBox(...bottom)])
  const [one, two] = [makeBox(...boldTop), makeBox(...boldBottom)]
  expect(alignPathsTo(base, makeLayer('b', [two, one]))).toEqual([one, two])
  expect(alignPathsTo(base, makeLayer('b', [one]))).toBeNull()
})
