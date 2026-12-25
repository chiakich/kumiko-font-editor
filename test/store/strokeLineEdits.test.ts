import '@/lib/registerPaper'

import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphLayerData, PathData, StrokeNode } from '@/domain'
import { setLockedPathIds } from '@/features/editor/locks/contourLocks'
import { addStrokePoint, findRoom } from '@/features/editor/strokes/strokePoint'
import {
  setActiveStrokePoint,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import { distance } from '@/lib/curves/bezier'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { drawAlike } from '@/lib/strokes/alikeStrokes'
import {
  addPointAt,
  makePointSmooth,
  removePointAt,
  type LineEdit,
} from '@/lib/strokes/lineEdits'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { readStroke, withStroke, type Stroke } from '@/lib/strokes/stroke'
import {
  listPointIndices,
  listSegments,
  moveLinePoint,
} from '@/lib/strokes/strokeLine'
import { useStore } from '@/store'
import { readLoadKey, useContourLocks } from '@/store/contourLocks'
import { listRevertible } from '@/store/masterEdits'

// A star is a point of the line, an s a smooth one.
const lineOf = (text: string): StrokeNode[] =>
  text.split(' ').map((item) => {
    const [x, y] = item.replace(/^[*s]/, '').split(',').map(Number)
    return {
      x: x!,
      y: y!,
      kind: /^[*s]/.test(item) ? 'oncurve' : 'offcurve',
      ...(item.startsWith('s') ? { smooth: true } : {}),
    }
  })
const S = '*250,750 420,900 500,600 s550,420 600,240 680,60 *820,160'
const BEND = '*200,700 *800,700 *760,100'
const CORNER = lineOf('*420,300 *500,650 *800,300')
const ID = 'path_abcdef'

const makeStroke = (line: StrokeNode[], weight: number): Stroke => ({
  line,
  weight: { x: weight, y: weight },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
})
const draw = (
  line: StrokeNode[],
  weight: number,
  more: Partial<Stroke> = {},
  kind: 'cubic' | 'quadratic' = 'cubic'
) =>
  drawStroke(
    { id: ID, closed: true, nodes: [] },
    { ...makeStroke(line, weight), ...more },
    kind
  )!

const store = () => useStore.getState()
const steps = () => useStore.temporal.getState().pastStates.length
const undo = () => useStore.temporal.getState().undo()
const glyph = () => store().fontData!.glyphs.A!
const layersOf = () => glyph().layerOrder!.map((id) => glyph().layers![id]!)
const pathsNow = () => layersOf().map(({ paths }) => paths[0]!)
const linesNow = () => pathsNow().map((path) => readStroke(path)!.line)
const kindsOf = (line: StrokeNode[]) => line.map(({ kind }) => kind)
// New nodes have a new id each time.
const shapeOf = ({ nodes, stroke }: PathData) => [
  nodes.map(({ x, y, kind }) => [x, y, kind]),
  stroke,
]
const isAlike = () =>
  checkGlyphInterpolationCompatibility(layersOf()).issues.length === 0
const edit = (change: LineEdit) => store().editStrokeLine('A', ID, change)

// The editor locks it in masters that are alike too, but they may not have been.
const lockIn = (masterId: string, ids: string[]) =>
  useContourLocks.setState({
    loadKey: readLoadKey(store()),
    glyphs: { A: { layers: { [masterId]: ids } } },
  } as never)

// One stroke in each master.
const load = (paths: PathData[], kind: 'cubic' | 'quadratic' = 'cubic') => {
  const changes = drawAlike(paths[0]!, paths.slice(1), kind)
  const layers = paths.map(
    (path, index): GlyphLayerData => ({
      id: `m${index}`,
      name: `m${index}`,
      type: 'master',
      associatedMasterId: `m${index}`,
      paths: [changes.get(path) ?? path],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    })
  )
  store().loadProjectState('project-a', 'A', {
    axes: {
      axes: [
        {
          name: 'Weight',
          label: 'Weight',
          tag: 'wght',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
      ],
      mappings: [],
    },
    sources: Object.fromEntries(
      layers.map(({ id }, index) => [
        id,
        { id, name: id, location: { Weight: index * 50 } },
      ])
    ),
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'm0',
        layerOrder: layers.map(({ id }) => id),
        layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
      },
    },
  } as unknown as FontData)
  store().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
}

beforeEach(() => setKeepsMastersAlike(true))
afterEach(() => {
  setActiveStrokePoint(null)
  setKeepsMastersAlike(true)
  store().closeProjectState()
})

it('adds a point in all masters without a change to any outline', () => {
  const wide = lineOf(S).map((node) => ({ ...node, x: node.x + 20 }))
  load([draw(lineOf(S), 40, { endWeight: 40 }), draw(wide, 110)])
  const before = pathsNow()
  edit(addPointAt({ segment: 1, t: 0.3 }))
  expect(pathsNow().map(({ nodes }) => nodes)).toEqual(
    before.map(({ nodes }) => nodes)
  )
  const [light, bold] = linesNow()
  expect(light).toHaveLength(10)
  expect(bold!.map(({ x, y }) => [Math.round((x - 20) * 100), y])).toEqual(
    light!.map(({ x, y }) => [Math.round(x * 100), y])
  )
  // No outline changed, so there is nothing to tell.
  expect(store().masterEdit).toBeNull()
  expect(steps()).toBe(1)
  undo()
  expect(pathsNow()).toEqual(before)
})

const EDITS: Array<[string, LineEdit, number]> = [
  ['deletes a point', removePointAt(3), 4],
  ['straightens a part', removePointAt(1), 5],
]
it.each(EDITS)(
  '%s in all masters, or only here on request',
  (_, change, count) => {
    load([draw(lineOf(S), 40), draw(lineOf(S), 110), draw(lineOf(S), 75)])
    const before = pathsNow()
    edit(change)
    expect(linesNow().map(({ length }) => length)).toEqual([
      count,
      count,
      count,
    ])
    expect(linesNow()[1]).toEqual(linesNow()[0])
    expect(isAlike()).toBe(true)
    expect(store().masterEdit!.missedIds).toEqual([])
    expect(steps()).toBe(1)
    const own = pathsNow()[0]
    store().revertOtherMasters()
    expect(pathsNow()).toEqual([own, before[1], before[2]])
    undo()
    undo()
    expect(pathsNow()).toEqual(before)
  }
)

it('stores no float noise', () => {
  load([draw(lineOf(S), 40), draw(lineOf(S), 110)])
  edit(addPointAt({ segment: 0, t: 0.37 }))
  edit(removePointAt(3))
  for (const { stroke } of pathsNow()) {
    for (const { x, y } of stroke!.line) {
      expect(`${x} ${y}`).toMatch(/^-?\d+(\.\d{1,2})? -?\d+(\.\d{1,2})?$/)
    }
  }
})

it('makes a point smooth where it is a corner, and leaves it where it is not', () => {
  const smooth = makePointSmooth(1, true)
  load([draw(lineOf(BEND), 40), draw(lineOf(BEND), 110)])
  edit(smooth)
  expect(linesNow().map(({ length }) => length)).toEqual([7, 7])
  expect(isAlike()).toBe(true)

  const line = smooth.change(lineOf(BEND))!
  load([
    draw(makePointSmooth(3, false).change(line)!, 40),
    draw(moveLinePoint(line, 2, { x: 700, y: 760 }), 110),
  ])
  const [, bold] = linesNow()
  edit(makePointSmooth(3, true))
  expect(linesNow()[0]![3]).toMatchObject({ smooth: true })
  expect(linesNow()[1]).toEqual(bold)
})

it('changes only this master where the switch is off', () => {
  setKeepsMastersAlike(false)
  load([draw(lineOf(S), 40), draw(lineOf(S), 110)])
  const [, bold] = pathsNow()
  edit(addPointAt({ segment: 0, t: 0.5 }))
  expect(isAlike()).toBe(true)
  edit(removePointAt(0))
  expect(linesNow()[0]).toHaveLength(7)
  expect(pathsNow()[1]).toBe(bold)
  expect(store().masterEdit).toBeNull()
})

it('says which master did not follow when they part, and only then', () => {
  const far = lineOf(S).map((node) => ({ ...node, y: node.y - 600 }))
  load([draw(lineOf(S), 40), draw(far, 40)])
  const [, bold] = pathsNow()
  edit(addPointAt({ segment: 0, t: 0.5 }))
  expect(store().masterEdit).toBeNull()
  edit(removePointAt(0))
  expect(pathsNow()[1]).toBe(bold)
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: ['m1'] })
  edit(removePointAt(0))
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: [] })

  // Another end has other points, so there is nothing to keep alike.
  load([draw(lineOf(S), 40), draw(lineOf(S), 40, { cut: 'round' })])
  const [, round] = pathsNow()
  edit(removePointAt(3))
  expect(pathsNow()[1]).toBe(round)
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: [] })
})

it('comes together again when the other master is changed the same way', () => {
  load([draw(lineOf(S), 40), draw(lineOf(S), 110)])
  edit(removePointAt(3))
  store().revertOtherMasters()
  expect(isAlike()).toBe(false)
  store().setActiveMasterId('m1')
  edit(removePointAt(3))
  expect(isAlike()).toBe(true)
})

it('leaves a locked stroke alone, here and in other masters', () => {
  load([draw(lineOf(S), 40), draw(lineOf(S), 110)])
  const before = pathsNow()
  setLockedPathIds(glyph(), new Set([ID]))
  edit(removePointAt(3))
  expect(pathsNow()).toEqual(before)
  expect(steps()).toBe(0)

  load([draw(lineOf(S), 40), draw(lineOf(S), 110)])
  const [, bold] = pathsNow()
  lockIn('m1', [ID])
  edit(removePointAt(3))
  expect(linesNow()[0]).toHaveLength(4)
  expect(pathsNow()[1]).toBe(bold)
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: ['m1'] })
})

const moveTo = (index: number, x: number, y: number) => {
  const stroke = readStroke(pathsNow()[0]!)!
  const line = moveLinePoint(stroke.line, index, { x, y })
  store().updateStrokes('A', [{ pathId: ID, stroke: { ...stroke, line } }])
}
const topOf = ({ nodes }: PathData) => Math.max(...nodes.map(({ y }) => y))

it('leaves the point of a corner alone that gets too sharp in another', () => {
  load([draw(CORNER, 40), draw(CORNER, 110)])
  const [, bold] = pathsNow()
  moveTo(0, 540, 290)
  expect(isAlike()).toBe(true)
  expect(topOf(pathsNow()[1]!)).toBe(topOf(bold!))
  expect(store().masterEdit).toBeNull()
})

// Another master as older versions drew it, with the corner cut off.
const loadCutCorner = () => {
  load([draw(CORNER, 40), draw(CORNER, 110)])
  const [, bold] = pathsNow()
  const top = topOf(bold!)
  const nodes = bold!.nodes.flatMap((node) =>
    node.y === top
      ? [
          { ...node, x: node.x - 40, y: top - 80 },
          { ...node, id: 'cut', x: node.x + 40, y: top - 80 },
        ]
      : [node]
  )
  const cut = withStroke(bold!, nodes, readStroke(bold!)!)
  useStore.setState((state) => {
    state.fontData!.glyphs.A!.layers!.m1!.paths = [cut]
  })
  useStore.temporal.getState().clear()
  return { cut, top }
}

it('tells when the outline of another master moves', () => {
  const { cut, top } = loadCutCorner()
  moveTo(0, 430, 300)
  expect(topOf(pathsNow()[1]!)).toBe(top)
  expect(listRevertible(store()).map(({ id }) => id)).toEqual(['m1'])
  expect(steps()).toBe(1)
  store().revertOtherMasters()
  expect(pathsNow()[1]).toEqual(cut)
  undo()
  undo()
  expect(pathsNow()[1]).toEqual(cut)
})

it('never moves the outline of a locked stroke in another master', () => {
  const { cut } = loadCutCorner()
  lockIn('m1', [ID])
  moveTo(0, 430, 300)
  expect(pathsNow()[1]).toEqual(cut)
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: ['m1'] })

  const stroke = readStroke(pathsNow()[0]!)!
  store().updateStrokes('A', [
    { pathId: ID, stroke: { ...stroke, cut: 'round' } },
  ])
  expect(readStroke(pathsNow()[0]!)!.cut).toBe('round')
  expect(pathsNow()[1]).toEqual(cut)
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: ['m1'] })
})

it('gives a locked stroke the points that another master needs', () => {
  load([draw(CORNER, 40), draw(CORNER, 110)])
  lockIn('m1', [ID])
  const [, bold] = pathsNow()
  moveTo(0, 540, 290)
  expect(isAlike()).toBe(true)
  expect(topOf(pathsNow()[1]!)).toBe(topOf(bold!))
  expect(store().masterEdit).toBeNull()
})

it('can still take a deletion back after a point was added', () => {
  load([draw(lineOf(S), 40), draw(lineOf(S), 110)])
  const [, bold] = pathsNow()
  edit(removePointAt(3))
  edit(addPointAt({ segment: 0, t: 0.5 }))
  edit(addPointAt({ segment: 0, t: 0.5 }))
  expect(listRevertible(store()).map(({ id }) => id)).toEqual(['m1'])
  store().revertOtherMasters()
  expect(pathsNow()[1]).toEqual(bold)
})

it('stays in step where only one master has a corner', () => {
  load([
    draw(lineOf(S), 40, { endWeight: 40 }),
    draw(lineOf(S), 110, { endWeight: 40 }),
  ])
  edit(makePointSmooth(3, false))
  const [path] = pathsNow()
  const stroke = readStroke(path!)!
  const boldLine = linesNow()[1]
  store().updateStrokes('A', [
    {
      pathId: ID,
      stroke: {
        ...stroke,
        line: moveLinePoint(stroke.line, 4, { x: 640, y: 330 }),
      },
    },
  ])
  expect(isAlike()).toBe(true)
  expect(linesNow()[1]).toEqual(boldLine)
})

const pressButton = () => {
  const stroke = readStroke(pathsNow()[0]!)!
  const { activePoint } = useStrokeState.getState()
  const room = findRoom(stroke.line, activePoint)
  if (room) addStrokePoint('A', { pathId: ID, stroke }, room, true)
  return Boolean(room)
}
const listLengths = (line: StrokeNode[]) =>
  listSegments(line).map(({ curve }) => distance(curve[0]!, curve.at(-1)!))

it.each([S, BEND, '*100,400 *900,400'])(
  'spreads points that are added one after the other over %s',
  (text) => {
    const line = lineOf(text)
    load([draw(line, 40), draw(line, 110)])
    setActiveStrokePoint({ pathId: ID, index: 0, count: line.length })
    for (let press = 0; press < 12; press += 1) expect(pressButton()).toBe(true)
    const lengths = listLengths(linesNow()[0]!)
    expect(lengths).toHaveLength(listSegments(line).length + 12)
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeLessThan(3)
    expect(isAlike()).toBe(true)
  }
)

it('puts no point where there is no room', () => {
  const short = lineOf('*100,400 *899,400 *900,400')
  load([draw(short, 40)])
  const { activePoint } = useStrokeState.getState()
  expect(activePoint).toBeNull()
  // The part after the clicked point is 1 unit long.
  expect(findRoom(short, { pathId: ID, index: 1, count: 3 })).toMatchObject({
    segment: 0,
  })
  edit(addPointAt({ segment: 1, t: 0.5 }))
  expect(steps()).toBe(0)
  let presses = 0
  while (pressButton() && presses < 200) presses += 1
  expect(presses).toBeLessThan(100)
  const [last, ...others] = listLengths(linesNow()[0]!).reverse()
  expect(last).toBe(1)
  expect(Math.min(...others)).toBeGreaterThan(9)
  expect(findRoom(lineOf('*0,0 *15,0'), null)).toBeNull()
})

const done = { add: 0, remove: 0, straighten: 0, smooth: 0, locked: 0 }
it.each([11, 12, 13, 14, 15, 16])(
  'keeps masters alike through any order of edits (%s)',
  (start) => {
    let seed = start * 7919
    const random = () => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    const pick = <T>(all: readonly T[]) =>
      all[Math.floor(random() * all.length)]!
    const shift = (size: number) => (random() - 0.5) * 2 * size
    const shapes = [
      S,
      BEND,
      '*100,400 *900,400',
      '*650,800 640,450 480,200 *150,50',
      '*300,750 380,480 600,160 *900,60',
      '*600,800 s600,400 600,250 500,100 *350,0',
    ]
    for (let round = 0; round < 5; round += 1) {
      const kind = pick(['cubic', 'quadratic'] as const)
      const ends = { cut: pick(['square', 'level'] as const) }
      const line = lineOf(pick(shapes))
      load(
        [40, 90, 65].slice(0, pick([2, 3])).map((weight, index) => {
          const moved = listPointIndices(line).reduce(
            (all, at) =>
              index === 0
                ? all
                : moveLinePoint(all, at, {
                    x: all[at]!.x + shift(8),
                    y: all[at]!.y + shift(8),
                  }),
            line
          )
          return draw(moved, weight, ends, kind)
        }),
        kind
      )
      expect(isAlike()).toBe(true)
      for (let step = 0; step < 5; step += 1) {
        const before = pathsNow()
        const past = steps()
        const [own] = linesNow()
        const points = listPointIndices(own!)
        const handles = own!.flatMap(({ kind: type }, index) =>
          type === 'offcurve' ? [index] : []
        )
        const inner = points.slice(1, -1)
        const [name, change] = pick(
          [
            [
              'add',
              addPointAt({ segment: 0, t: 0.2 + random() * 0.6 }),
            ] as const,
            [
              'add',
              addPointAt({ segment: points.length - 2, t: 0.5 }),
            ] as const,
            points.length > 2 &&
              (['remove', removePointAt(pick(points))] as const),
            handles.length > 0 &&
              (['straighten', removePointAt(pick(handles))] as const),
            inner.length > 0 &&
              ([
                'smooth',
                makePointSmooth(pick(inner), random() < 0.7),
              ] as const),
          ].filter((item) => item !== false)
        )
        edit(change)
        if (pathsNow()[0] === before[0]) {
          expect(pathsNow()).toEqual(before)
          continue
        }
        done[name] += 1
        const label = `${round} ${step} ${name}`
        expect(isAlike(), label).toBe(true)
        expect(steps(), label).toBe(past + 1)
        for (const path of pathsNow()) {
          expect(
            path.nodes.every(({ x, y }) => Number.isFinite(x + y)),
            label
          ).toBe(true)
          expect(kindsOf(readStroke(path)!.line), label).toEqual(
            kindsOf(linesNow()[0]!)
          )
        }
        if (name === 'add') {
          expect(
            pathsNow().map(({ nodes }) => nodes),
            label
          ).toEqual(before.map(({ nodes }) => nodes))
        }
        const after = pathsNow()
        undo()
        expect(pathsNow(), label).toEqual(before)
        useStore.temporal.getState().redo()
        expect(pathsNow(), label).toEqual(after)
        if (random() < 0.3) {
          const last = after.length - 1
          undo()
          lockIn(`m${last}`, [ID])
          edit(change)
          expect(pathsNow()[last], label).toEqual(before[last])
          expect(pathsNow()[0], label).not.toEqual(before[0])
          undo()
          lockIn(`m${last}`, [])
          edit(change)
          expect(pathsNow().map(shapeOf), label).toEqual(after.map(shapeOf))
          done.locked += 1
        }
      }
    }
  }
)

it('has tried each kind of edit', () => {
  expect(Math.min(...Object.values(done))).toBeGreaterThan(5)
})
