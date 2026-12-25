import { describe, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { distance } from '@/lib/curves/bezier'
import { readContour } from '@/lib/curves/contour'
import type { CurveSelection } from '@/lib/curves/editGlyphCurves'
import {
  LEAST_TOLERANCE,
  MOST_TOLERANCE,
  readGlyphSimplifier,
  USUAL_TOLERANCE,
} from '@/lib/curves/simplify/simplifyGlyph'
import {
  drawBlob,
  flatten,
  listCorners,
  measureGap,
  split,
  traceDisc,
  tracePicture,
  worstNewTurn,
} from '@/lib/curves/simplify/testBlowUps'
import { curve, makePath, off, on, quad } from '@/lib/curves/testOutlines'
import { describeOutline } from '@/lib/strokes/stroke'

// The end of a level stroke in a Song typeface, with its triangle.
const songStroke = () =>
  makePath([
    on(100, 400),
    on(700, 400),
    on(762, 462),
    off(772, 472),
    off(784, 470),
    curve(792, 460),
    off(820, 425),
    off(850, 398),
    curve(880, 380),
    off(896, 370),
    off(892, 360),
    curve(876, 360),
    on(100, 360),
  ])
const roundStroke = () =>
  makePath([
    curve(140, 100),
    on(600, 100),
    off(622, 100),
    off(640, 118),
    curve(640, 140),
    off(640, 162),
    off(622, 180),
    curve(600, 180),
    on(140, 180),
    off(118, 180),
    off(100, 162),
    curve(100, 140),
    off(100, 118),
    off(118, 100),
  ])
const sweep = () =>
  makePath([
    curve(420, 720),
    on(480, 690),
    off(478, 480),
    off(380, 250),
    curve(150, 60),
    on(138, 76),
    off(330, 260),
    off(420, 480),
  ])
const ring = () =>
  makePath([
    quad(500, 700),
    off(583, 700),
    off(700, 583),
    quad(700, 500),
    off(700, 417),
    off(583, 300),
    quad(500, 300),
    off(417, 300),
    off(300, 417),
    quad(300, 500),
    off(300, 583),
    off(417, 700),
  ])

const makeLayer = (paths: PathData[], id = 'm'): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width: 1000 },
})

const reduce = (
  paths: PathData[],
  {
    tolerance = USUAL_TOLERANCE,
    selection = null,
    others = [],
    fallbackKind = 'cubic' as const,
  }: {
    tolerance?: number
    selection?: CurveSelection | null
    others?: GlyphLayerData[]
    fallbackKind?: 'cubic' | 'quadratic'
  } = {}
) => {
  const layer = makeLayer(paths)
  const glyph = {
    id: 'g',
    name: 'g',
    layers: Object.fromEntries([layer, ...others].map((one) => [one.id, one])),
  } as unknown as GlyphData
  return readGlyphSimplifier(glyph, layer, selection, {
    unitsPerEm: 1000,
    fallbackKind,
  }).simplify(tolerance)
}

const designs = { songStroke, roundStroke, sweep, ring }
// Extremes are points of their own, which the hook was drawn without.
const usualNodes = { songStroke: 20, roundStroke: 14, sweep: 8, ring: 12 }

describe('reducing the points of an outline', () => {
  const keepsShape = (many: PathData, few: PathData, original: PathData) => {
    expect(measureGap(many, few)).toBeLessThan(2)
    const kept = listCorners(few)
    for (const corner of listCorners(original)) {
      expect(kept.some((one) => distance(one, corner) <= 2.5)).toBe(true)
    }
  }

  for (const [name, draw] of Object.entries(designs)) {
    const usual = usualNodes[name as keyof typeof designs]
    const fallbackKind = name === 'ring' ? 'quadratic' : 'cubic'

    it(`takes back the ${name} that was flattened`, () => {
      const many = flatten(draw(), 6)
      const few = reduce([many], { fallbackKind })!.paths.m![0]!
      expect(few.nodes.length).toBeLessThanOrEqual(usual)
      keepsShape(many, few, draw())
    })

    it(`takes back the ${name} that was split`, () => {
      const many = split(draw(), 4)
      const few = reduce([many])!.paths.m![0]!
      expect(few.nodes.length).toBeLessThanOrEqual(usual)
      keepsShape(many, few, draw())
    })

    it(`leaves the ${name} as it was drawn`, () => {
      expect(reduce([draw()])).toBeNull()
    })
  }

  it('finds the outline of a traced picture', () => {
    const many = tracePicture(roundStroke())
    expect(many.nodes.length).toBeGreaterThan(1000)
    const few = reduce([many])!.paths.m![0]!
    expect(few.nodes.length).toBeLessThanOrEqual(16)
    keepsShape(many, few, roundStroke())
  })

  it('finds the top of a round shape between two points', () => {
    const round = makePath(
      Array.from({ length: 90 }, (_, index) =>
        on(
          Math.round(500 + 180 * Math.cos((index * Math.PI) / 45)),
          Math.round(300 + 220 * Math.sin((index * Math.PI) / 45))
        )
      )
    )
    expect(round.nodes.some(({ x }) => x === 500)).toBe(false)
    const { nodes } = reduce([round])!.paths.m![0]!
    expect(nodes).toHaveLength(12)
    expect(nodes).toContainEqual(expect.objectContaining({ x: 500, y: 520 }))
  })

  it('redraws a box with round corners and straight sides', () => {
    const box = makePath([
      on(140, 100),
      on(300, 100),
      off(322, 100),
      off(340, 118),
      on(340, 140),
      on(340, 640),
      off(340, 662),
      off(322, 680),
      on(300, 680),
      on(140, 680),
      off(118, 680),
      off(100, 662),
      on(100, 640),
      on(100, 140),
      off(100, 118),
      off(118, 100),
    ])
    const dotted = flatten(split(box, 5), 0.25)
    expect(dotted.nodes.length).toBeGreaterThan(30)
    const { nodes } = reduce([dotted])!.paths.m![0]!
    expect(nodes.length).toBeLessThanOrEqual(20)
  })

  it('leaves no row of dots on the edge of a traced box', () => {
    const box = tracePicture(
      makePath([on(100, 200), on(160, 200), on(160, 450), on(100, 450)])
    )
    expect(box.nodes.length).toBeGreaterThan(300)
    expect(reduce([box])!.paths.m![0]!.nodes).toHaveLength(4)
  })

  it.each([
    [on(102, 100), on(167, 174), on(237, 110), on(163, 323)],
    [on(103, 100), on(183, 171), on(253, 103), on(165, 307)],
  ])('leaves no dots on the slanted edges of a traced picture', (...nodes) => {
    const { paths } = reduce([tracePicture(makePath(nodes))])!
    expect(paths.m![0]!.nodes.length).toBeLessThanOrEqual(10)
  })

  it('bends no smooth point beside a part that stays', () => {
    const nodes = [
      ...[on(284, 340), off(268, 336), on(257, 322), off(246, 308)],
      ...[off(254, 276), off(278, 260), on(301, 260), off(324, 260)],
      ...[on(337, 270), off(350, 280), off(356, 300), off(336, 334)],
      ...[on(318, 339), off(300, 344)],
    ].map((node) =>
      node.kind === 'oncurve'
        ? { ...node, segmentType: 'quadratic' as const, smooth: true }
        : node
    )
    const path = makePath(nodes)
    expect(
      worstNewTurn(path, reduce([path])?.paths.m![0] ?? path)
    ).toBeLessThan(2.6)
  })

  it.each(['quadratic', 'cubic'] as const)(
    'keeps the joins of random %s outlines smooth',
    (kind) => {
      let changed = 0
      for (let seed = 1; seed <= 60; seed += 1) {
        const path = drawBlob(kind, seed)
        const result = reduce([path], { fallbackKind: kind })
        if (!result) continue
        changed += 1
        expect(worstNewTurn(path, result.paths.m![0]!)).toBeLessThan(2.6)
      }
      expect(changed).toBeGreaterThan(5)
    }
  )

  it.each([2, 2.5, 3])('redraws a round trace of dots of %s units', (size) => {
    const trace = traceDisc(150, size)
    const { paths } = reduce([trace], { fallbackKind: 'cubic' })!
    expect(paths.m![0]!.nodes.length).toBeLessThanOrEqual(14)
  })

  it('counts points and handles before and after', () => {
    const many = split(ring(), 4)
    const result = reduce([many])!
    expect(result.before).toBe(many.nodes.length)
    expect(result.after).toBe(result.paths.m![0]!.nodes.length)
    expect(result.contours).toBe(1)
  })

  it('needs fewer points the further the outline may move', () => {
    const many = [flatten(sweep(), 6), flatten(songStroke(), 6)]
    const [exact, usual, simple] = [
      LEAST_TOLERANCE,
      USUAL_TOLERANCE,
      MOST_TOLERANCE,
    ].map((tolerance) => reduce(many, { tolerance })?.after ?? Infinity)
    expect(usual).toBeLessThan(exact!)
    expect(simple).toBeLessThanOrEqual(usual!)
  })

  it('draws with the curves that the outline has', () => {
    const kindsOf = (path: PathData) =>
      new Set(readContour(path)!.segments.map(({ kind }) => kind))
    const quadratic = reduce([split(ring(), 4)])!.paths.m![0]!
    expect(kindsOf(quadratic)).toEqual(new Set(['quadratic']))
    const cubic = reduce([split(sweep(), 4)], { fallbackKind: 'quadratic' })!
    expect(kindsOf(cubic.paths.m![0]!)).toEqual(new Set(['line', 'cubic']))
  })

  it('keeps small notches and steps that are meant', () => {
    const drawn = makePath([
      on(100, 100),
      on(396, 100),
      on(400, 108),
      on(404, 100),
      on(700, 100),
      on(700, 180),
      on(690, 180),
      on(690, 190),
      on(100, 190),
    ])
    expect(reduce([drawn], { tolerance: 2 })).toBeNull()
    const few = reduce([split(drawn, 4)], { tolerance: 2 })!.paths.m![0]!
    expect(few.nodes).toHaveLength(drawn.nodes.length)
  })

  it('does not bring two outlines together that are close', () => {
    const upper = flatten(ring(), 6)
    // The same round, three units further out.
    const lower = makePath(
      split(ring(), 1).nodes.map((node) => ({
        ...node,
        x: Math.round(500 + (node.x - 500) * 1.015),
        y: Math.round(500 + (node.y - 500) * 1.015),
      }))
    )
    const result = reduce([upper, lower], {
      tolerance: MOST_TOLERANCE,
      fallbackKind: 'quadratic',
    })!
    expect(measureGap(result.paths.m![0]!, upper)).toBeLessThan(1.5)
  })
})

describe('reducing the points of several masters', () => {
  const bolder = (path: PathData) => ({
    ...path,
    nodes: path.nodes.map((node) => ({
      ...node,
      x: Math.round(node.x * 1.12),
      y: Math.round(node.y * 0.96),
    })),
  })
  const shapeOf = ({ nodes }: PathData) => nodes.map(({ kind }) => kind)

  it('takes the same points from all of them', () => {
    const many = split(sweep(), 4)
    const other = makeLayer([bolder(many)], 'bold')
    const result = reduce([many], { others: [other] })!
    const [light, bold] = [result.paths.m![0]!, result.paths.bold![0]!]
    expect(light.nodes.length).toBeLessThan(many.nodes.length * 0.6)
    expect(shapeOf(bold)).toEqual(shapeOf(light))
    expect(measureGap(bold, other.paths[0]!)).toBeLessThan(2)
  })

  it('keeps what only one of them needs', () => {
    const plain = makePath([
      on(0, 0),
      on(200, 0),
      on(400, 0),
      on(400, 100),
      on(0, 100),
    ])
    expect(reduce([plain])!.after).toBe(4)
    const bent = {
      ...plain,
      nodes: plain.nodes.map((node, index) =>
        index === 1 ? { ...node, y: 20 } : node
      ),
    }
    expect(reduce([plain], { others: [makeLayer([bent], 'bold')] })).toBeNull()
  })

  it('leaves a master alone that has other points', () => {
    const many = split(sweep(), 4)
    const result = reduce([many], { others: [makeLayer([ring()], 'bold')] })!
    expect(Object.keys(result.paths)).toEqual(['m'])
  })
})

describe('what is reduced', () => {
  const pick = (path: PathData, nodes = path.nodes): CurveSelection => ({
    nodeIds: nodes.map(({ id }) => `${path.id}:${id}`),
    segment: null,
  })

  it('leaves the contours alone that are not selected', () => {
    const paths = [split(sweep(), 4), split(ring(), 4)]
    const result = reduce(paths, { selection: pick(paths[1]!) })!
    expect(result.before).toBe(paths[1]!.nodes.length)
    expect(result.paths.m![0]).toBe(paths[0])
    expect(result.paths.m![1]).not.toBe(paths[1])
  })

  it('leaves the rest of a contour alone', () => {
    const path = split(sweep(), 4)
    const part = path.nodes.filter(({ y }) => y >= 300)
    const few = reduce([path], { selection: pick(path, part) })!.paths.m![0]!
    const kept = new Set(few.nodes.map(({ id }) => id))
    const below = path.nodes.filter(({ y }) => y < 250)
    expect(below.length).toBeGreaterThan(5)
    expect(below.every(({ id }) => kept.has(id))).toBe(true)
    expect(few.nodes.length).toBeLessThan(path.nodes.length)
  })

  it('counts only the part that is selected', () => {
    const path = split(sweep(), 4)
    const part = path.nodes.filter(({ y }) => y >= 300)
    const { before, after } = reduce([path], { selection: pick(path, part) })!
    // The curves at both ends reach a little further.
    expect(before).toBeLessThanOrEqual(part.length + 4)
    expect(after).toBeLessThan(before / 2)
  })

  it('leaves locked contours and live strokes alone', () => {
    const locked = split(sweep(), 4)
    const outline = split(ring(), 4)
    const stroke = {
      line: [
        { x: 300, y: 500, kind: 'oncurve' as const },
        { x: 700, y: 500, kind: 'oncurve' as const },
      ],
      weight: { x: 80, y: 80 },
      cut: 'square' as const,
      startWeight: 100,
      endWeight: 100,
    }
    const live = {
      ...outline,
      stroke: { ...stroke, outline: describeOutline(outline.nodes, stroke) },
    }
    const selection = {
      nodeIds: [],
      segment: null,
      lockedPathIds: new Set([locked.id]),
    }
    expect(reduce([locked, live], { selection })).toBeNull()
    expect(reduce([locked, outline], { selection })!.paths.m![0]).toBe(locked)
  })

  it('keeps named points and the ends of an open path', () => {
    const many = split(sweep(), 4)
    const named = many.nodes.find(
      ({ kind, x, y }) => kind === 'oncurve' && y > 300 && y < 500 && x > 300
    )!
    const path = {
      ...many,
      closed: false,
      nodes: many.nodes
        .slice(
          0,
          many.nodes.findLastIndex(({ kind }) => kind === 'oncurve') + 1
        )
        .map((node) => (node === named ? { ...node, name: 'top' } : node)),
    }
    const { nodes } = reduce([path])!.paths.m![0]!
    expect(nodes.length).toBeLessThan(path.nodes.length / 2)
    expect(nodes.some(({ name }) => name === 'top')).toBe(true)
    expect(nodes[0]).toMatchObject({ x: 420, y: 720 })
  })
})
