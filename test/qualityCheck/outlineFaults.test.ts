import { describe, expect, it } from 'vitest'
import type { GlyphLayerData, PathData, PathNode } from '@/domain'
import {
  curve,
  listPoints,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'
import { planOutlineFix } from '@/lib/qualityCheck/fixOutline'
import {
  listOutlineFaults,
  type OutlineFault,
} from '@/lib/qualityCheck/outlineFaults'

const path = (id: string, nodes: PathNode[], closed = true): PathData => ({
  id,
  closed,
  nodes: nodes.map((node, index) => ({ ...node, id: `n${index}` })),
})
const box = (x0: number, y0: number, x1: number, y1: number) => [
  on(x0, y0),
  on(x1, y0),
  on(x1, y1),
  on(x0, y1),
]
const reversed = (nodes: PathNode[]) => nodes.toReversed()
const find = (paths: PathData[], ...others: PathData[][]) =>
  listOutlineFaults(paths, others, 1000)
const kindsOf = (paths: PathData[], ...others: PathData[][]) =>
  find(paths, ...others).map(({ kind }) => kind)
const asLayer = (paths: PathData[], id = 'm'): GlyphLayerData => ({
  id,
  name: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})
const fix = (paths: PathData[], fault: OutlineFault) =>
  planOutlineFix([asLayer(paths)], fault, 1000)?.[0] ?? null
const fixOnly = (paths: PathData[]) => {
  const faults = find(paths)
  expect(faults).toHaveLength(1)
  const fixed = fix(paths, faults[0]!)
  expect(fixed).not.toBeNull()
  return fixed!
}

describe('outlines that are as they should be', () => {
  it('says nothing about counters, islands and overlapping strokes', () => {
    const ring = [
      path('outer', box(0, 0, 900, 900)),
      path('hole', reversed(box(100, 100, 800, 800))),
      path('island', box(300, 300, 600, 600)),
    ]
    expect(kindsOf(ring)).toEqual([])
    // Its corners are in ink, but the middle is not.
    expect(
      kindsOf([
        path('frame', [
          on(0, 0),
          on(900, 0),
          on(900, 100),
          on(100, 100),
          on(100, 800),
          on(900, 800),
          on(900, 900),
          on(0, 900),
        ]),
        path('post', box(400, 50, 500, 850)),
      ])
    ).toEqual([])
    // It fills what the hole leaves open.
    expect(
      kindsOf([
        path('outer', box(0, 0, 900, 900)),
        path('hole', reversed(box(300, 300, 600, 600))),
        path('patch', box(200, 200, 700, 700)),
      ])
    ).toEqual([])
  })

  it('leaves slanted and uneven strokes alone', () => {
    const slanted = [on(0, 0), on(600, 1), on(600, 61), on(0, 60)]
    const flared = [on(0, 0), on(600, 0), on(620, 62), on(-10, 61)]
    const short = [on(0, 0), on(150, 1), on(150, 60), on(0, 60)]
    const twoOff = [on(0, 0), on(600, 2), on(600, 60), on(0, 60)]
    for (const nodes of [slanted, flared, short, twoOff]) {
      expect(kindsOf([path('one', nodes)])).toEqual([])
    }
  })

  it('takes the first point said again at the end as part of the file', () => {
    expect(
      kindsOf([path('cff', [on(0, 0), on(300, 0), on(300, 300), on(0, 0)])])
    ).toEqual([])
  })

  it('reads contours of nothing but handles', () => {
    const round = [off(0, 0), off(100, 0), off(100, 100), off(0, 100)]
    expect(kindsOf([path('dot', round)])).toEqual([])
  })

  it('does not fail on broken numbers', () => {
    expect(
      kindsOf([path('nan', [on(0, 0), on(Number.NaN, 0), on(5, 90)])])
    ).toEqual([])
  })
})

describe('open contours', () => {
  it('closes a small gap with a line and merges ends in one place', () => {
    const gap = [on(0, 0), on(300, 0), on(300, 300), on(10, 10)]
    const [closed] = fixOnly([path('gap', gap, false)])
    expect(closed!.closed).toBe(true)
    expect(closed!.nodes).toHaveLength(4)

    const touching = [
      on(0, 0),
      on(300, 0),
      off(300, 200),
      off(100, 200),
      curve(0, 0),
    ]
    const [merged] = fixOnly([path('touching', touching, false)])
    expect(merged!.nodes).toHaveLength(4)
    expect(merged!.nodes[0]).toMatchObject({ x: 0, segmentType: 'cubic' })
  })

  it('offers nothing where it is not clear what belongs together', () => {
    const wide = path(
      'wide',
      [on(0, 0), on(300, 0), on(300, 300), on(0, 300)],
      false
    )
    const halves = [
      path('upper', [on(0, 0), on(10, 50), on(20, 0)], false),
      path('lower', [on(0, 0), on(10, -50), on(20, 0)], false),
    ]
    for (const fault of [...find([wide]), ...find(halves)]) {
      expect(fault).toMatchObject({
        kind: 'open',
        canFix: false,
        isBlocking: true,
      })
    }
    expect(fix([wide], find([wide])[0]!)).toBeNull()
  })
})

describe('scraps, doubles and spikes', () => {
  const good = path('good', box(500, 500, 700, 700))

  it('deletes a scrap but not a point with a name', () => {
    const scrap = path('scrap', [on(1, 1), on(3, 1), on(3, 3)])
    expect(fixOnly([good, scrap])).toEqual([good])
    const anchor = path('anchor', [{ ...on(1, 1), name: 'top' }], false)
    expect(find([good, anchor])).toMatchObject([
      { kind: 'scrap', canFix: false, isBlocking: true },
    ])
  })

  it('merges two points in one place and keeps the curve', () => {
    const nodes = [
      on(0, 0),
      off(0, 100),
      off(100, 200),
      curve(200, 200),
      on(200, 200),
      on(200, 0),
    ]
    const [fixed] = fixOnly([path('one', nodes)])
    expect(listPoints(fixed!)).toEqual(
      listPoints(path('one', nodes)).toSpliced(4, 1)
    )
    expect(fixed!.nodes[3]).toMatchObject({ segmentType: 'cubic' })
  })

  it('keeps the point that has a name', () => {
    const nodes = [
      on(0, 0),
      off(100, 0),
      quad(200, 200),
      { ...on(200, 200), name: 'hook' },
      on(0, 200),
    ]
    const [fixed] = fixOnly([path('one', nodes)])
    expect(fixed!.nodes[2]).toMatchObject({
      name: 'hook',
      segmentType: 'quadratic',
    })
  })

  it('cuts a spike off, wherever the contour begins', () => {
    const nodes = [on(0, 0), on(200, 0), on(200, 80), on(200, 300), on(0, 80)]
    const spiked = [...nodes.slice(0, 2), on(200, 300), on(200, 80), on(0, 80)]
    for (let start = 0; start < spiked.length; start += 1) {
      const turned = [...spiked.slice(start), ...spiked.slice(0, start)]
      for (const list of [turned, [...turned, turned[0]!]]) {
        const [fixed] = fixOnly([path('one', list)])
        expect(find([fixed!])).toEqual([])
        expect(
          new Set(listPoints(fixed!).map(([x, y]) => `${x},${y}`))
        ).toEqual(new Set(['0,0', '200,0', '200,80', '0,80']))
      }
    }
  })

  it('leaves no doubled point where a spike went back to where it began', () => {
    const nodes = [on(0, 0), on(200, 0), on(300, 0), on(200, 0), on(100, 200)]
    const [fixed] = fixOnly([path('one', nodes)])
    expect(listPoints(fixed!)).toEqual([
      [0, 0],
      [200, 0],
      [100, 200],
    ])
  })
})

describe('the shape after a fix', () => {
  // Points as [x, y, kind], with the doubled point or spike among curves.
  const quadratic = [
    quad(0, 0),
    off(150, -80),
    quad(300, 0),
    on(300, 300),
    on(0, 300),
    on(0, 0),
    off(0, 0),
  ]
  const cubic = [
    curve(0, 0),
    off(100, -80),
    off(200, -80),
    curve(300, 0),
    on(300, 300),
    on(0, 300),
    on(0, 0),
    off(0, 0),
    off(0, 0),
  ]
  const spiked = [
    on(200, 300),
    on(200, 80),
    off(150, 130),
    off(50, 130),
    curve(0, 80),
    on(0, 0),
    on(200, 0),
    on(200, 80),
  ]
  const turnedAll = (nodes: PathNode[]) =>
    nodes.map((_, start) => [...nodes.slice(start), ...nodes.slice(0, start)])

  it.each([
    ['quadratic', quadratic],
    ['cubic', cubic],
  ])('stays for a doubled %s point at any start', (_, nodes) => {
    for (const turned of turnedAll(nodes)) {
      const before = path('a', turned)
      expect(kindsOf([before])).toEqual(['doubledPoint'])
      const [fixed] = fixOnly([before])
      expect(measureChange(before, fixed!)).toBeLessThan(0.01)
      expect(find([fixed!])).toEqual([])
    }
  })

  it('loses only the spike at any start', () => {
    const wanted = path('w', spiked.slice(1, -1))
    for (const turned of turnedAll(spiked)) {
      const [fixed] = fixOnly([path('a', turned)])
      expect(measureChange(wanted, fixed!)).toBeLessThan(0.01)
      expect(fixed!.nodes).toHaveLength(6)
    }
  })

  it('takes any number of points in one place for one problem', () => {
    const nodes = [
      on(0, 0),
      off(100, -50),
      quad(300, 0),
      off(300, 0),
      quad(300, 0),
      on(300, 0),
      on(300, 0),
      on(300, 300),
    ]
    for (const turned of turnedAll(nodes)) {
      const before = path('a', turned)
      expect(kindsOf([before])).toEqual(['doubledPoint'])
      const [fixed] = fixOnly([before])
      expect(measureChange(before, fixed!)).toBeLessThan(0.01)
      expect(fixed!.nodes).toHaveLength(4)
    }
  })

  it('has every point that has a name', () => {
    const named = (nodes: PathNode[], at: number[]) =>
      nodes.map((node, index) =>
        at.includes(index) ? { ...node, name: `p${index}` } : node
      )
    const both = [path('a', named(quadratic, [0, 5]))]
    expect(fix(both, find(both)[0]!)).toBeNull()
    const tip = [path('a', named(spiked, [0]))]
    expect(fix(tip, find(tip)[0]!)).toBeNull()
  })
})

describe('edges that are 1 unit off', () => {
  it('are left alone where a side beside them is slanted or round', () => {
    const slanted = [on(0, 0), on(600, 1), on(603, 60), on(0, 60)]
    const round = [
      on(0, 0),
      on(600, 1),
      off(620, 20),
      off(620, 40),
      curve(600, 60),
      on(0, 60),
    ]
    for (const nodes of [slanted, round]) {
      expect(kindsOf([path('one', nodes)])).toEqual([])
    }
  })

  it('are left alone with no exact edge beside them', () => {
    const both = [on(0, 0), on(600, 1), on(600, 61), on(0, 60)]
    const far = [on(0, 0), on(600, 1), on(600, 400), on(0, 400)]
    for (const nodes of [both, far]) {
      expect(kindsOf([path('one', nodes)])).toEqual([])
    }
  })

  it.each([
    [on(100, 0), on(700, 1), on(700, 60), on(100, 60), 'y', 'nearLevel'],
    [on(100, 0), on(160, 0), on(160, 600), on(101, 600), 'x', 'nearLevel'],
  ] as const)('are made straight', (a, b, c, d, axis, kind) => {
    const before = [path('one', [a, b, c, d])]
    expect(kindsOf(before)).toEqual([kind])
    const [fixed] = fixOnly(before)
    expect(find([fixed!])).toEqual([])
    const values = fixed!.nodes.map((node) => node[axis])
    expect(new Set(values).size).toBe(2)
  })

  it('goes to the level that other points are on', () => {
    const before = [
      path('one', [on(0, 0), on(600, 1), on(600, 60), on(0, 60)]),
      path('two', box(700, 1, 900, 60)),
    ]
    const [fixed] = fixOnly(before)
    expect(listPoints(fixed!).slice(0, 2)).toEqual([
      [0, 1],
      [600, 1],
    ])
  })

  it('moves the first point where the file says it again', () => {
    const nodes = [on(0, 0), on(600, 1), on(600, 60), on(0, 60), on(0, 0)]
    const other = path('two', box(700, 1, 900, 60))
    const [fixed] = fixOnly([path('one', nodes), other])
    expect(listPoints(fixed!)[4]).toEqual([0, 1])
  })
})

describe('contours in the place of others', () => {
  const ring = [
    path('outer', box(0, 0, 900, 900)),
    path('hole', reversed(box(100, 100, 800, 800))),
  ]

  it('cuts out what runs the same way as the ink around it', () => {
    const filled = [ring[0]!, path('inner', box(100, 100, 800, 800))]
    expect(kindsOf(filled)).toEqual(['covered'])
    expect(kindsOf(fixOnly(filled))).toEqual([])
  })

  it('removes the second copy, also with another first point', () => {
    const nodes = box(200, 200, 700, 260)
    const turned = [...nodes.slice(2), ...nodes.slice(0, 2)]
    const paths = [...ring, path('copy', box(0, 0, 900, 900))]
    expect(fixOnly(paths)).toEqual(ring)
    expect(fixOnly([path('one', nodes), path('two', turned)])).toHaveLength(1)
  })

  it('keeps the copy that is ink or hole as it should be', () => {
    const inkGone = [path('wrong', reversed(ring[0]!.nodes)), ...ring]
    const [cancelled] = find(inkGone)
    expect(cancelled).toMatchObject({
      kind: 'doubledContour',
      isCancelled: true,
    })
    expect(fix(inkGone, cancelled!)!.map(({ id }) => id)).toEqual([
      'outer',
      'hole',
    ])
    const holeGone = [...ring, path('wrong', box(100, 100, 800, 800))]
    expect(fixOnly(holeGone).map(({ id }) => id)).toEqual(['outer', 'hole'])
  })
})

describe('holes and copies', () => {
  const outer = path('outer', box(0, 0, 900, 900))
  const hole = (id: string) => path(id, reversed(box(200, 200, 600, 600)))

  it('takes two holes in one place for the ink they make', () => {
    const paths = [outer, hole('one'), hole('two')]
    expect(find(paths)).toMatchObject([
      { kind: 'doubledContour', isCancelled: true },
    ])
    expect(fixOnly(paths).map(({ id }) => id)).toEqual(['outer', 'one'])
  })

  it('offers no fix where the hole would still be covered', () => {
    const paths = [
      outer,
      path('second', box(-50, -50, 800, 800)),
      path('inner', box(200, 200, 600, 600)),
    ]
    const inner = find(paths).find(({ pathId }) => pathId === 'inner')
    expect(inner?.kind).toBe('covered')
    expect(fix(paths, inner!)).toBeNull()
  })
})

it('measures scraps by the size of the em', () => {
  const small = path('small', [on(0, 0), on(3, 0), on(3, 3)])
  const kinds = (unitsPerEm: number) =>
    listOutlineFaults([small], [], unitsPerEm).map(({ kind }) => kind)
  expect(kinds(1000)).toEqual(['scrap'])
  expect(kinds(256)).toEqual([])
})

describe('with other masters', () => {
  it('reports a hole that is turned in this master only', () => {
    const master = (id: string, isTurned: boolean) => [
      path(`${id}o`, box(0, 0, 900, 900)),
      path(
        `${id}h`,
        isTurned
          ? box(100, 100, 800, 800)
          : [on(100, 100), on(100, 800), on(800, 800), on(800, 100)]
      ),
    ]
    const [wrong, right] = [master('a', true), master('b', false)]
    const faults = find(wrong, right)
    expect(faults.map(({ kind }) => kind)).toEqual(['covered'])
    expect(find(right, wrong)).toEqual([])
    const plan = planOutlineFix(
      [asLayer(wrong, 'a'), asLayer(right, 'b')],
      faults[0]!,
      1000
    )!
    expect(plan[1]).toEqual(right)
    // It starts at the same corner, so nothing twists in between.
    expect(listPoints(plan[0]![1]!)).toEqual(listPoints(right[1]!))
  })

  it('says nothing of an overlap that ends in another master', () => {
    const master = (x: number) => [
      path('stem', box(0, 0, 100, 900)),
      path('bar', box(x, 400, x + 60, 460)),
    ]
    expect(kindsOf(master(20))).toEqual(['covered'])
    expect(kindsOf(master(20), master(80))).toEqual([])
  })

  const doubled = (height: number) => [
    path('one', [on(0, 0), on(300, 0), on(300, 0), on(300, height)]),
  ]
  const serif = [path('one', [on(0, 0), on(300, 0), on(300, 40), on(300, 90)])]

  it('allows points to meet in one master only', () => {
    expect(kindsOf(doubled(90), doubled(120))).toEqual(['doubledPoint'])
    expect(kindsOf(doubled(90), doubled(120), serif)).toEqual([])
  })
})

it('tells one place in the glyph from another', () => {
  const outer = path('outer', box(0, 0, 900, 900))
  const at = (x: number) =>
    find([outer, path('in', box(x, x, x + 100, x + 100))])[0]!.shape
  expect(at(100)).not.toBe(at(600))
})

it('knows the same fault again after the glyph moved', () => {
  const at = (x: number): OutlineFault =>
    find([
      path('p', [on(x, 0), on(x + 600, 1), on(x + 600, 60), on(x, 60)]),
    ])[0]!
  expect(at(0).shape).toBe(at(37).shape)
})
