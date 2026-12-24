import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  curve,
  listPoints,
  makePath,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'
import { startTurn, toAngle } from '@/lib/glyph/turnPaths'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { getStroke } from '@/lib/strokes/stroke'

const K = 0.5523
const makeOval = (rx: number, ry: number, id?: string) => {
  const at = (x: number, y: number) =>
    [Math.round(500 + rx * x), Math.round(400 + ry * y)] as const
  const knot = (x: number, y: number) => on(...at(x, y), 'cubic', true)
  return makePath(
    [
      knot(1, 0),
      off(...at(1, K)),
      off(...at(K, 1)),
      knot(0, 1),
      off(...at(-K, 1)),
      off(...at(-1, K)),
      knot(-1, 0),
      off(...at(-1, -K)),
      off(...at(-K, -1)),
      knot(0, -1),
      off(...at(K, -1)),
      off(...at(1, -K)),
    ],
    true,
    id
  )
}
const makeBar = (id?: string) =>
  makePath([on(100, 100), on(200, 100), on(200, 700), on(100, 700)], true, id)

// As the store does it.
const turnBy = (paths: PathData[], degrees: number) => {
  const turn = startTurn(paths, 'cubic')!
  const angle = toAngle(turn.degrees + degrees)
  const results = turn.to(angle)!
  turn.remember(angle, results)
  return results
}
const areWhole = (paths: PathData[]) =>
  paths.every(({ nodes }) =>
    nodes.every(({ x, y }) => Number.isInteger(x) && Number.isInteger(y))
  )

describe('turning outlines', () => {
  it('turns clockwise around the middle, a quarter exactly', () => {
    const [bar] = turnBy([makeBar()], 90)
    expect(listPoints(bar!)).toEqual([
      [-150, 450],
      [-150, 350],
      [450, 350],
      [450, 450],
    ])
  })

  it('keeps to whole units and comes back without wear', () => {
    const paths = [makeOval(230, 90), makeBar()]
    let turned = paths
    for (let step = 0; step < 36; step += 1) {
      turned = turnBy(turned, 10)
      expect(areWhole(turned)).toBe(true)
    }
    expect(turned.map(listPoints)).toEqual(paths.map(listPoints))
  })

  it('gives the same as one turn after many small ones', () => {
    let small = [makeOval(230, 90, 'a')]
    for (let step = 0; step < 50; step += 1) small = turnBy(small, 0.6)
    const [once] = turnBy([makeOval(230, 90, 'b')], 30)
    expect(listPoints(small[0]!)).toEqual(listPoints(once!))
  })

  it('remembers after a move and a rename, but not after another edit', () => {
    const bar = makeBar()
    const [turned] = turnBy([bar], 33)
    const moved = {
      ...turned!,
      name: 'renamed',
      nodes: turned!.nodes.map((node) => ({
        ...node,
        x: node.x + 7,
        y: node.y - 3,
      })),
    }
    const [back] = turnBy([moved], -33)
    expect(listPoints(back!)).toEqual(
      listPoints(bar).map(([x, y]) => [x! + 7, y! - 3])
    )
    expect(back).toMatchObject({ id: bar.id, name: 'renamed' })

    const edited = {
      ...turned!,
      nodes: turned!.nodes.map((node, index) =>
        index ? node : { ...node, x: node.x + 1 }
      ),
    }
    expect(startTurn([edited], 'cubic')!.degrees).toBe(0)
    expect(startTurn([turned!], 'cubic')!.degrees).toBe(33)
  })

  // The handles of a dot are so short that one unit is a visible corner.
  it.each([
    [230, 90, 1.2],
    [20, 20, 5],
    [15, 15, 5],
    [10, 10, 5],
  ])('keeps smooth points smooth at %i by %i', (rx, ry, corner) => {
    const [oval] = turnBy([makeOval(rx, ry)], 17.3)
    const { nodes } = oval!
    nodes.forEach((node, index) => {
      if (node.kind !== 'oncurve') return
      const [before, after] = [nodes.at(index - 1)!, nodes[index + 1]!]
      const [ax, ay] = [node.x - before.x, node.y - before.y]
      const [bx, by] = [after.x - node.x, after.y - node.y]
      const bend = Math.atan2(ax * by - ay * bx, ax * bx + ay * by)
      expect(Math.abs((bend * 180) / Math.PI)).toBeLessThan(corner)
    })
  })

  it('leaves the points of quadratic and open outlines what they are', () => {
    const paths = [
      makePath([quad(0, 0), off(100, 200), off(200, 200), quad(300, 0)]),
      makePath([on(0, 0), curve(400, 100)], false),
    ]
    const turned = turnBy(paths, 20)
    turned.forEach((path, index) => {
      expect(path.closed).toBe(paths[index]!.closed)
      const kindsOf = ({ nodes }: PathData) =>
        nodes.map((node) => ({ ...node, x: 0, y: 0 }))
      expect(kindsOf(path)).toEqual(kindsOf(paths[index]!))
    })
  })

  it('turns the centre line of a stroke and keeps its weight', () => {
    const stroke = drawStroke(
      { id: 'path_abcdef', closed: true, nodes: [] },
      {
        line: [on(100, 300), on(500, 300)],
        weight: { x: 60, y: 60 },
        cut: 'square',
        startWeight: 100,
        endWeight: 100,
        isClockwise: false,
      } as Parameters<typeof drawStroke>[1],
      'cubic'
    )!
    const [turned] = turnBy([stroke], 90)
    expect(getStroke(turned!)).toMatchObject({
      weight: { x: 60, y: 60 },
      line: [
        { x: 300, y: 500 },
        { x: 300, y: 100 },
      ],
    })
  })

  it('has nothing to turn in a single point', () => {
    expect(startTurn([makePath([on(1, 1)])], 'cubic')).toBeNull()
  })
})

it('gives an angle up to half a turn either way', () => {
  expect([0, 180, 181, -180, 370, -0.04, 12.34].map(toAngle)).toEqual([
    0, 180, -179, 180, 10, 0, 12.3,
  ])
})
