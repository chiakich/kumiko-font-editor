import { describe, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import {
  editGlyphCorners,
  readGlyphCorners,
  type CornerRadii,
} from '@/lib/corners/editGlyphCorners'
import { directionOf, pointAt } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'
import { listCrossings } from '@/lib/corners/crossings'
import type { CurveSelection } from '@/lib/curves/editGlyphCurves'
import {
  curve,
  listPoints,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'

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

interface Wish {
  radius: number | null
  inner?: boolean
  masters?: PathData[][]
  selection?: CurveSelection | null
  radiiOf?: (layer: GlyphLayerData) => CornerRadii
  maxRadius?: number
}

const edit = (
  paths: PathData[],
  { radius, inner = false, masters = [], ...rest }: Wish
) => {
  const layers = [paths, ...masters].map((own, index) =>
    makeLayer(`m${index}`, own)
  )
  const glyph: GlyphData = {
    id: 'A',
    name: 'A',
    activeLayerId: 'm0',
    layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
  }
  const corners = readGlyphCorners(
    glyph,
    layers[0]!,
    rest.selection ?? null,
    rest.maxRadius ?? 100
  )
  const result = editGlyphCorners(corners, {
    radiiOf:
      rest.radiiOf ??
      (radius === null ? null : () => ({ outer: radius, inner: radius })),
    includesInner: inner,
    fallbackKind: 'cubic',
  })
  const outlines = layers.map((layer) => ({
    ...layer,
    paths: result.paths?.[layer.id] ?? layer.paths,
  }))
  return { ...result, count: corners, outlines, first: outlines[0]!.paths }
}

const box = (left: number, bottom: number, right: number, top: number) =>
  makePath([on(left, bottom), on(right, bottom), on(right, top), on(left, top)])

const angle = () =>
  makePath([
    on(0, 0),
    on(300, 0),
    on(300, 60),
    on(60, 60),
    on(60, 300),
    on(0, 300),
  ])

const pick = (path: PathData, ...indexes: number[]): CurveSelection => ({
  nodeIds: indexes.map((index) => `${path.id}:${path.nodes[index]!.id}`),
  segment: null,
})

const expectWholeUnits = (paths: PathData[]) =>
  paths.flatMap(listPoints).forEach(([x, y]) => {
    expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true)
  })

// The largest bend where two pieces meet, in degrees.
const readKink = (path: PathData) => {
  const contour = readContour(path)!
  const curves = contour.segments.flatMap((_, index) =>
    listCurves(contour, index)
  )
  return Math.max(
    ...curves.map((here, index) => {
      const next = curves[(index + 1) % curves.length]!
      const into = directionOf(pointAt(here, 0.999), pointAt(here, 1))!
      const out = directionOf(pointAt(next, 0), pointAt(next, 0.001))!
      const dot = into.x * out.x + into.y * out.y
      return (Math.acos(Math.min(1, dot)) * 180) / Math.PI
    })
  )
}

describe('rounding', () => {
  it('puts a circular arc on every corner', () => {
    const { first, corners, tight, joined } = edit([box(0, 0, 400, 300)], {
      radius: 50,
    })
    expect([corners, tight, joined]).toEqual([4, 0, 0])
    expect(first[0]!.nodes).toHaveLength(16)
    expectWholeUnits(first)
    const contour = readContour(first[0]!)!
    const arcs = contour.segments.flatMap((segment, index) =>
      segment.handles.length > 0 ? listCurves(contour, index) : []
    )
    expect(arcs).toHaveLength(4)
    for (const arc of arcs) {
      for (const t of [0.25, 0.5, 0.75]) {
        const { x, y } = pointAt(arc, t)
        const center = { x: x < 200 ? 50 : 350, y: y < 150 ? 50 : 250 }
        expect(
          Math.abs(Math.hypot(x - center.x, y - center.y) - 50)
        ).toBeLessThan(1)
      }
    }
    expect(readKink(first[0]!)).toBeLessThan(1)
  })

  it('ends a narrow stroke in clean half circles', () => {
    const { first, joined, tight } = edit([box(0, 0, 400, 60)], { radius: 90 })
    expect([joined, tight]).toEqual([4, 0])
    expect(first[0]!.nodes.filter(({ kind }) => kind === 'oncurve')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ x: 0, y: 30 }),
        expect.objectContaining({ x: 400, y: 30 }),
      ])
    )
    expect(first[0]!.nodes).toHaveLength(14)
    expect(readKink(first[0]!)).toBeLessThan(1)
  })

  it('leaves inner corners alone unless they are wanted', () => {
    const outerOnly = edit([angle()], { radius: 20 })
    expect(outerOnly.count).toMatchObject({ outer: 5, inner: 1 })
    expect(outerOnly.corners).toBe(5)
    expect(listPoints(outerOnly.first[0]!)).toContainEqual([60, 60])
    const both = edit([angle()], {
      radius: null,
      inner: true,
      radiiOf: () => ({ outer: 20, inner: 10 }),
    })
    expect(both.corners).toBe(6)
    const points = listPoints(both.first[0]!)
    expect(points).not.toContainEqual([60, 60])
    expect(points).toContainEqual([70, 60])
    expect(points).toContainEqual([60, 70])
  })

  it('does not round where strokes overlap or touch', () => {
    const foot = box(170, 50, 230, 300)
    const { first, corners } = edit([box(0, 0, 400, 60), foot], { radius: 10 })
    expect(corners).toBe(6)
    expect(listPoints(first[1]!)).toContainEqual([170, 50])
    expect(listPoints(first[1]!)).toContainEqual([230, 50])
    const flush = edit([box(0, 0, 400, 60), box(170, 60, 230, 300)], {
      radius: 10,
    })
    expect(flush.corners).toBe(6)
    expect(listPoints(flush.first[1]!)).toContainEqual([170, 60])
  })

  it('tells the inside of a counter from the outside', () => {
    const counter = makePath([
      on(60, 60),
      on(60, 240),
      on(240, 240),
      on(240, 60),
    ])
    const { count, first } = edit([box(0, 0, 300, 300), counter], {
      radius: 20,
    })
    expect(count).toMatchObject({ outer: 4, inner: 4 })
    expect(first[1]).toBe(counter)
    const followed = edit([box(0, 0, 300, 300), counter], {
      radius: 20,
      inner: true,
    })
    expect(followed.corners).toBe(8)
  })

  it('cuts curves instead of drawing them again', () => {
    const bowl = makePath([
      on(0, 0),
      on(400, 0),
      off(400, 200),
      off(200, 400),
      curve(0, 400),
    ])
    const { first, corners } = edit([bowl], { radius: 30 })
    expect(corners).toBe(3)
    expectWholeUnits(first)
    expect(readKink(first[0]!)).toBeLessThan(1.5)
    // No further than the tip of a right angle is from its arc.
    expect(measureChange(bowl, first[0]!)).toBeLessThan(14)
    const back = edit(first, { radius: null })
    expect(back.corners).toBe(3)
    expect(measureChange(bowl, back.first[0]!)).toBeLessThan(2)
  })

  it('keeps quadratic outlines quadratic', () => {
    const bowl = makePath([
      on(0, 0),
      on(400, 0),
      off(400, 200),
      off(200, 400),
      quad(0, 400),
    ])
    const { first, corners } = edit([bowl, box(500, 0, 700, 200)], {
      radius: 30,
    })
    expect(corners).toBe(7)
    const kinds = first.flatMap(({ nodes }) =>
      nodes.map((node) => (node.kind === 'oncurve' ? node.segmentType : 'off'))
    )
    expect(kinds).toContain('quadratic')
    expect(kinds).not.toContain('cubic')
    expectWholeUnits(first)
  })

  it('keeps the ends of an open path', () => {
    const open = makePath([on(0, 0), on(200, 0), on(200, 200)], false)
    const { first, corners } = edit([open], { radius: 40 })
    expect(corners).toBe(1)
    expect(listPoints(first[0]!)[0]).toEqual([0, 0])
    expect(listPoints(first[0]!).at(-1)).toEqual([200, 200])
    expect(first[0]!.closed).toBe(false)
    expect(first[0]!.nodes).toHaveLength(6)
  })
})

describe('selection', () => {
  it('rounds the picked corner only and selects its arc', () => {
    const square = box(0, 0, 300, 300)
    const { first, corners, nodeIds } = edit([square], {
      radius: 40,
      selection: pick(square, 2),
    })
    expect(corners).toBe(1)
    expect(first[0]!.nodes).toHaveLength(7)
    const again = edit(first, {
      radius: 80,
      selection: { nodeIds, segment: null },
    })
    expect(again.corners).toBe(1)
    expect(listPoints(again.first[0]!)).toContainEqual([300, 220])
    expect(listPoints(again.first[0]!)).not.toContainEqual([300, 260])
  })

  it('takes a picked inner corner whatever the setting', () => {
    const shape = angle()
    const { corners } = edit([shape], { radius: 20, selection: pick(shape, 3) })
    expect(corners).toBe(1)
  })
})

describe('way back', () => {
  it.each([12, 40, 200])(
    'makes corners rounded by %i sharp again',
    (radius) => {
      const shape = angle()
      const round = edit([shape], { radius, inner: true })
      const { first } = edit(round.first, { radius: null, maxRadius: 260 })
      expect(measureChange(shape, first[0]!)).toBeLessThan(1.5)
      expect(first[0]!.nodes).toHaveLength(shape.nodes.length)
    }
  )

  it('gives a rounded corner the new radius instead of a second arc', () => {
    const shape = box(0, 0, 400, 300)
    const direct = edit([shape], { radius: 24 })
    const twice = edit(edit([shape], { radius: 60 }).first, { radius: 24 })
    expect(measureChange(direct.first[0]!, twice.first[0]!)).toBeLessThan(1.5)
    expect(twice.first[0]!.nodes).toHaveLength(direct.first[0]!.nodes.length)
  })

  it('takes wide bends for the shape of a stroke, unless picked', () => {
    const { first, nodeIds } = edit([box(0, 0, 900, 900)], { radius: 300 })
    expect(edit(first, { radius: null }).corners).toBe(0)
    const { corners } = edit(first, {
      radius: null,
      selection: { nodeIds, segment: null },
    })
    expect(corners).toBe(4)
  })
})

// As a TrueType font has them: two unequal quadratic arcs, both longer one way.
const roundEnded = () =>
  makePath(
    [
      on(300, 300),
      off(300, 341),
      quad(262, 341),
      on(100, 341),
      off(60, 341),
      quad(60, 304),
      off(60, 268),
      quad(100, 268),
      on(262, 268),
      off(300, 268),
      quad(300, 300),
    ].slice(1)
  )

// A slanted stroke whose end begins with short curves on one side.
const slanted = () =>
  makePath([
    on(866, 131),
    off(806, 360),
    quad(717, 557),
    off(702, 592),
    quad(702, 602),
    off(702, 636),
    quad(741, 636),
    off(753, 636),
    off(777, 615),
    quad(787, 596),
    off(843, 485),
    quad(900, 327),
    on(960, 131),
  ])

describe('round stroke ends', () => {
  it('get both corners back', () => {
    const { first, corners } = edit([roundEnded()], { radius: null })
    expect(corners).toBe(4)
    expect(listPoints(first[0]!).toSorted()).toEqual(
      [
        [60, 268],
        [60, 341],
        [300, 268],
        [300, 341],
      ].toSorted()
    )
  })

  it.each([null, 12])('never keep half of the end (radius %s)', (radius) => {
    const { first, corners } = edit([slanted()], { radius })
    expect(corners).toBe(radius ? 4 : 2)
    const ys = listPoints(first[0]!).map(([, y]) => y!)
    // The flat end is at a right angle to the stroke, so it stands out a bit.
    expect(Math.max(...ys)).toBeLessThan(670)
    const near = first[0]!.nodes.filter(
      ({ kind, y }) => kind === 'oncurve' && y > 600
    )
    // A quadratic arc has a point halfway.
    expect(near).toHaveLength(radius ? 6 : 2)
  })

  it('are left alone when they are not round enough to tell', () => {
    const bowl = makePath([
      on(0, 0),
      on(100, 0),
      off(100, 260),
      off(0, 260),
      curve(0, 100),
    ])
    expect(edit([bowl], { radius: null }).first[0]).toBe(bowl)
  })
})

describe('boxes', () => {
  // Drawn by hand, so the corners differ a little and one is hardly round.
  const uneven = () =>
    makePath([
      on(140, 0),
      on(660, 0),
      off(720, 0),
      quad(742, 27),
      off(764, 53),
      quad(764, 110),
      on(764, 590),
      off(764, 650),
      quad(742, 675),
      off(720, 700),
      quad(660, 700),
      on(140, 700),
      off(82, 700),
      quad(61, 675),
      off(40, 650),
      quad(40, 592),
      on(40, 110),
      off(40, 52),
      quad(61, 26),
      off(82, 0),
    ])

  it('get all corners back once one is recognised', () => {
    const { first, corners } = edit([uneven()], {
      radius: null,
      maxRadius: 120,
    })
    expect(corners).toBe(4)
    expect(listPoints(first[0]!)).toHaveLength(4)
  })

  it('keep a curve that is much larger than the round corner', () => {
    const bowl = makePath([
      on(0, 0),
      on(280, 0),
      off(291, 0),
      off(300, 9),
      curve(300, 20),
      on(300, 100),
      off(300, 210),
      off(210, 300),
      curve(100, 300),
      on(0, 300),
    ])
    expect(edit([bowl], { radius: null, maxRadius: 60 }).corners).toBe(1)
  })
})

describe('odd outlines', () => {
  it('leaves an arc that ends in the corner it stands for', () => {
    // Its tangents meet within a unit of the end of the arc.
    const { first } = edit(
      [
        makePath([
          on(0, 0),
          on(200, 0),
          off(210, 0),
          quad(211, 1),
          on(211, 200),
          on(0, 200),
        ]),
      ],
      { radius: 30 }
    )
    const points = listPoints(first[0]!)
    points.forEach(([x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length]!
      expect([x, y]).not.toEqual([nextX, nextY])
    })
  })

  it('takes doubled points without failing', () => {
    const shape = makePath([
      on(0, 0),
      on(300, 0),
      on(300, 0),
      on(300, 200),
      on(0, 200),
    ])
    expect(edit([shape], { radius: 30 }).corners).toBeGreaterThanOrEqual(2)
  })

  it('has one point where an arc takes up nearly a whole edge', () => {
    const shape = makePath([
      on(0, 0),
      off(0, 15),
      off(10, 30),
      curve(10, 30),
      on(200, 300),
      on(300, 300),
      on(300, 0),
    ])
    const { first } = edit([shape], { radius: 40 })
    const places = listPoints(first[0]!).map((point) => point.join())
    expect(new Set(places).size).toBe(places.length)
    // The point that was there stays, not the end of the arc.
    expect(first[0]!.nodes).toContainEqual(
      expect.objectContaining({ id: shape.nodes[3]!.id, x: 10, y: 30 })
    )
  })

  it('does not let arcs cut through a narrow place', () => {
    const narrow = makePath([
      on(0, 0),
      on(400, 0),
      on(400, 300),
      on(210, 12),
      on(190, 12),
      on(0, 300),
    ])
    const { first } = edit([narrow], { radius: 200, inner: true })
    expect(listCrossings(readContour(first[0]!)!)).toEqual([])
  })

  it('rounds both corners of a stroke end alike', () => {
    const stroke = makePath(
      [
        on(0, 0),
        on(60, 0),
        on(62, 10),
        off(70, 100),
        off(75, 250),
        curve(75, 400),
        on(-15, 400),
        off(-10, 250),
        off(-5, 100),
        curve(0, 0),
      ].slice(0, -1)
    )
    const { tight } = edit([stroke], { radius: 25 })
    expect(tight).toBe(0)
  })
})

describe('masters', () => {
  it('stay compatible where only one of them has room', () => {
    const { outlines, corners, joined, otherLayers } = edit(
      [box(0, 0, 400, 60)],
      {
        radius: 50,
        masters: [[box(0, 0, 400, 200)]],
      }
    )
    expect([corners, joined, otherLayers]).toEqual([4, 4, 1])
    expect(haveCompatiblePaths(outlines[0]!, outlines[1]!)).toBe(true)
    expect(listPoints(outlines[1]!.paths[0]!)).toContainEqual([50, 0])
    const back = edit(outlines[0]!.paths, {
      radius: null,
      masters: [outlines[1]!.paths],
    })
    expect(haveCompatiblePaths(back.outlines[0]!, back.outlines[1]!)).toBe(true)
    expect(
      measureChange(box(0, 0, 400, 200), back.outlines[1]!.paths[0]!)
    ).toBeLessThan(1.5)
  })

  it('have a radius each', () => {
    const { outlines } = edit([box(0, 0, 400, 300)], {
      radius: null,
      radiiOf: ({ id }) =>
        id === 'm0' ? { outer: 20, inner: 20 } : { outer: 45, inner: 45 },
      masters: [[box(0, 0, 400, 300)]],
    })
    expect(listPoints(outlines[0]!.paths[0]!)).toContainEqual([20, 0])
    expect(listPoints(outlines[1]!.paths[0]!)).toContainEqual([45, 0])
  })

  it('leaves a layer with another outline alone', () => {
    const other = angle()
    const { outlines, otherLayers } = edit([box(0, 0, 400, 300)], {
      radius: 20,
      masters: [[other]],
    })
    expect(otherLayers).toBe(0)
    expect(outlines[1]!.paths[0]).toBe(other)
  })
})
