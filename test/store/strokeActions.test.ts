import '@/lib/registerPaper'

import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'

const LINE: Stroke['line'] = [
  { x: 100, y: 300, kind: 'oncurve' },
  { x: 400, y: 300, kind: 'oncurve' },
  { x: 400, y: 100, kind: 'offcurve' },
  { x: 300, y: 0, kind: 'offcurve' },
  { x: 150, y: 0, kind: 'oncurve' },
]
const STROKE: Stroke = {
  line: LINE,
  weight: { x: 80, y: 40 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
}

const makeLayer = (id: string, paths: PathData[] = []): GlyphLayerData => ({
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

const makeGlyph = (id: string, paths?: PathData[]): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'light',
  layerOrder: ['light', 'bold'],
  layers: { light: makeLayer('light', paths), bold: makeLayer('bold') },
})

const store = () => useStore.getState()
const steps = () => useStore.temporal.getState().pastStates.length
const undo = () => useStore.temporal.getState().undo()
const redo = () => useStore.temporal.getState().redo()
const pathsOf = (id = 'A', layer = 'light') =>
  store().fontData!.glyphs[id]!.layers![layer]!.paths
const strokeOf = (id = 'A') => readStroke(pathsOf(id).at(-1)!)
const add = (stroke = STROKE) => store().addStroke('A', stroke)!
const moveAll = (move: (point: { x: number; y: number }) => object) => {
  const path = pathsOf().at(-1)!
  return path.nodes.map((node) => ({
    pathId: path.id,
    nodeId: node.id,
    newPos: { x: node.x, y: node.y, ...move(node) },
  }))
}

beforeEach(() => {
  store().loadProjectState('project-a', 'Project A', {
    glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
  })
  store().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
})
afterEach(() => store().closeProjectState())

it('adds a stroke to the shown layer only, selected and in one undo step', () => {
  const id = add()
  expect(strokeOf()).toMatchObject(STROKE)
  expect(pathsOf('A', 'bold')).toEqual([])
  expect(store().selectedNodeIds).toEqual(
    pathsOf()[0]!.nodes.map((node) => `${id}:${node.id}`)
  )
  expect(steps()).toBe(1)
  undo()
  expect(pathsOf()).toEqual([])
  redo()
  expect(strokeOf()).toMatchObject(STROKE)
})

it('changes a stroke in one undo step and keeps the selection whole', () => {
  const id = add()
  const before = pathsOf()
  store().updateStrokes('A', [
    { pathId: id, stroke: { ...strokeOf()!, cut: 'round' } },
  ])
  expect(strokeOf()!.cut).toBe('round')
  expect(store().selectedNodeIds).toHaveLength(pathsOf()[0]!.nodes.length)
  expect(pathsOf()[0]!.id).toBe(id)
  expect(steps()).toBe(2)
  undo()
  expect(pathsOf()).toEqual(before)
})

it('keeps the weight of a stroke that is resized and fills the new box', () => {
  add()
  const boxOf = () => {
    const nodes = pathsOf()[0]!.nodes.filter(({ kind }) => kind === 'oncurve')
    const xs = nodes.map(({ x }) => x)
    const ys = nodes.map(({ y }) => y)
    return [xs, ys].flatMap((v) => [Math.min(...v), Math.max(...v)])
  }
  const [left, right, bottom, top] = boxOf() as [number, number, number, number]
  store().updateNodePositions(
    'A',
    moveAll(({ x, y }) => ({ x: x * 2 - 50, y: y * 0.5 }))
  )
  expect(strokeOf()!.weight).toEqual(STROKE.weight)
  const box = [left * 2 - 50, right * 2 - 50, bottom / 2, top / 2]
  boxOf().forEach((edge, index) =>
    expect(Math.abs(edge - box[index]!)).toBeLessThanOrEqual(1.5)
  )
  expect(steps()).toBe(2)
})

it('gives a stroke that was turned upright the weight of upright ones', () => {
  add({ ...STROKE, line: LINE.slice(0, 2) })
  store().updateNodePositions(
    'A',
    moveAll(({ x, y }) => ({ x: -y, y: x }))
  )
  const xs = pathsOf()[0]!.nodes.map(({ x }) => x)
  expect(Math.max(...xs) - Math.min(...xs)).toBe(80)
})

it('takes the centre line along when the outline is only moved', () => {
  add()
  const { nodes } = pathsOf()[0]!
  store().updateNodePositions(
    'A',
    moveAll(({ x }) => ({ x: x + 33 }))
  )
  expect(pathsOf()[0]!.nodes.map(({ id }) => id)).toEqual(
    nodes.map(({ id }) => id)
  )
  expect(strokeOf()!.line[0]).toMatchObject({ x: 133, y: 300 })
})

it('leaves an outline alone that was changed by hand, until undo', () => {
  add()
  const [first] = moveAll(({ x }) => ({ x: x + 1 }))
  store().updateNodePositions('A', [first!])
  expect(strokeOf()).toBeNull()
  const edited = pathsOf()[0]!.nodes
  store().updateNodePositions(
    'A',
    moveAll(({ x }) => ({ x: x * 2 }))
  )
  expect(pathsOf()[0]!.nodes.map(({ x }) => x)).toEqual(
    edited.map(({ x }) => x * 2)
  )
  undo()
  undo()
  expect(strokeOf()).toMatchObject(STROKE)
})

it('turns a stroke into a plain contour without a change to its outline', () => {
  const id = add()
  const { nodes } = pathsOf()[0]!
  store().releaseStrokes('A', [id])
  expect(pathsOf()).toEqual([{ id, closed: true, nodes }])
  expect(steps()).toBe(2)
  store().releaseStrokes('A', [id])
  expect(steps()).toBe(2)
  undo()
  expect(strokeOf()).toMatchObject(STROKE)
})

it('stays a stroke when only its direction or first point changes', () => {
  const id = add()
  store().reversePaths('A', [id])
  expect(strokeOf()).toMatchObject({ line: LINE, isClockwise: true })
  store().setStartPoint('A', id, pathsOf()[0]!.nodes[3]!.id)
  expect(strokeOf()).toMatchObject({ line: LINE, isClockwise: true })
})

it('runs the way of the outlines that are there', () => {
  add()
  const { nodes } = pathsOf()[0]!
  store().createPath('B', {
    id: 'other',
    closed: true,
    nodes: [...nodes].reverse(),
  })
  store().setSelectedGlyphId('B')
  store().addStroke('B', { ...STROKE, line: LINE.slice(0, 2) })
  expect(strokeOf()!.isClockwise).toBe(false)
  expect(strokeOf('B')!.isClockwise).toBe(true)
})

it('has quadratic curves where the glyph has', () => {
  store().createPath('A', {
    id: 'other',
    closed: true,
    nodes: [
      { id: 'a', x: 0, y: 0, kind: 'oncurve', segmentType: 'quadratic' },
      { id: 'b', x: 50, y: 50, kind: 'offcurve' },
    ],
  })
  add()
  expect(
    new Set(
      pathsOf()[1]!.nodes.flatMap((node) =>
        node.kind === 'oncurve' ? [node.segmentType] : []
      )
    )
  ).toEqual(new Set(['line', 'quadratic']))
})

it('scales strokes of many glyphs without changing their weight', () => {
  add()
  store().applyBatchNodePositions([
    { glyphId: 'A', updates: moveAll(({ y }) => ({ y: y * 0.8 })) },
  ])
  expect(strokeOf()).toMatchObject({ weight: STROKE.weight })
  expect(strokeOf()!.line[0]!.x).toBe(100)
  expect(strokeOf()!.line[0]!.y).toBeLessThan(250)
})

it('does not draw over an outline that was changed in the other master', () => {
  const id = add()
  const copy = () =>
    store().copyStrokes('A', 'light', [id], { bold: { x: 2, y: 2 } })
  copy()
  expect(pathsOf('A', 'bold')).toHaveLength(1)
  store().setSelectedLayerId('bold')
  const [node] = pathsOf('A', 'bold')[0]!.nodes
  store().updateNodePositions('A', [
    { pathId: id, nodeId: node!.id, newPos: { x: node!.x - 30, y: node!.y } },
  ])
  const edited = pathsOf('A', 'bold')
  const before = steps()
  store().setSelectedLayerId('light')
  copy()
  expect(pathsOf('A', 'bold')).toEqual(edited)
  expect(steps()).toBe(before)
})

it('follows the font in a glyph without curves', () => {
  store().createPath('B', {
    id: 'other',
    closed: true,
    nodes: [
      { id: 'a', x: 0, y: 0, kind: 'oncurve', segmentType: 'quadratic' },
      { id: 'b', x: 50, y: 50, kind: 'offcurve' },
    ],
  })
  add()
  const segments = () =>
    pathsOf()[0]!.nodes.map((node) =>
      node.kind === 'oncurve' ? node.segmentType : null
    )
  expect(segments()).toContain('quadratic')
  expect(segments()).not.toContain('cubic')
})

const kindsOf = (nodes: PathData['nodes']) =>
  nodes.map((node) => (node.kind === 'oncurve' ? node.segmentType : 'handle'))
const bothMasters = (index = 0) =>
  (['light', 'bold'] as const).map((id) => pathsOf('A', id)[index]!)
const expectAlike = (index = 0) => {
  const [light, bold] = bothMasters(index)
  expect(kindsOf(light!.nodes)).toEqual(kindsOf(bold!.nodes))
}
const S_LINE: Stroke['line'] = [
  { x: 250, y: 750, kind: 'oncurve' },
  { x: 420, y: 900, kind: 'offcurve' },
  { x: 500, y: 600, kind: 'offcurve' },
  { x: 550, y: 420, kind: 'oncurve', smooth: true },
  { x: 600, y: 200, kind: 'offcurve' },
  { x: 680, y: 60, kind: 'offcurve' },
  { x: 820, y: 160, kind: 'oncurve' },
]
const THIN: Stroke = { ...STROKE, line: S_LINE, weight: { x: 40, y: 40 } }

it('keeps masters alike when a stroke is copied and when either changes', () => {
  const id = add(THIN)
  store().copyStrokes('A', 'light', [id], { bold: { x: 3, y: 3 } })
  expectAlike()
  expect(bothMasters().map((path) => readStroke(path)!.weight)).toEqual([
    { x: 40, y: 40 },
    { x: 120, y: 120 },
  ])

  for (const [layer, weight] of [
    ['light', 160],
    ['bold', 10],
  ] as const) {
    store().setSelectedLayerId(layer)
    const paths = bothMasters()
    const stroke = readStroke(pathsOf('A', layer)[0]!)!
    const before = steps()
    store().updateStrokes('A', [
      { pathId: id, stroke: { ...stroke, weight: { x: weight, y: weight } } },
    ])
    expectAlike()
    expect(bothMasters().every((path) => readStroke(path))).toBe(true)
    expect(steps()).toBe(before + 1)
    undo()
    expect(bothMasters()).toEqual(paths)
  }
})

it('matches the strokes of masters by their order when ids differ', () => {
  const id = add(THIN)
  store().copyStrokes('A', 'light', [id], { bold: { x: 3, y: 3 } })
  const { fontData } = store()
  const glyph = structuredClone(fontData!.glyphs['A']!)
  glyph.layers!['bold']!.paths[0]!.id = 'from a file'
  store().loadProjectState('project-b', 'B', { glyphs: { A: glyph } })
  store().setSelectedGlyphId('A')
  store().updateStrokes('A', [
    { pathId: id, stroke: { ...THIN, weight: { x: 160, y: 160 } } },
  ])
  expectAlike()
  expect(pathsOf('A', 'bold')[0]!.id).toBe('from a file')
})

it('leaves the other master alone when it has the points already', () => {
  const id = add()
  store().copyStrokes('A', 'light', [id], { bold: { x: 2, y: 2 } })
  const bold = pathsOf('A', 'bold')
  store().updateStrokes('A', [
    { pathId: id, stroke: { ...STROKE, weight: { x: 82, y: 42 } } },
  ])
  expect(pathsOf('A', 'bold')).toBe(bold)
})

it.each([true, false])(
  'makes strokes thicker and other outlines too, with cleanup %s',
  (cleanup) => {
    store().createPath('A', {
      id: 'box',
      closed: true,
      nodes: [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ].map(([x, y], index) => ({
        id: `n${index}`,
        x: x!,
        y: y!,
        kind: 'oncurve' as const,
        segmentType: 'line' as const,
      })),
    })
    const id = add()
    const other = add({ ...STROKE, cut: 'round' })
    const before = steps()
    store().applyOutlineOffset('A', 10, { cleanup })
    expect(steps()).toBe(before + 1)
    const [box, stroke] = pathsOf()
    expect(Math.max(...box!.nodes.map(({ x }) => x))).toBe(110)
    expect(readStroke(stroke!)).toMatchObject({
      line: LINE,
      weight: { x: 100, y: 60 },
    })
    store().applyOutlineOffset('A', -500, { cleanup, pathIds: [id] })
    expect(readStroke(pathsOf()[1]!)!.weight).toEqual({ x: 1, y: 1 })
    expect(pathsOf()[0]).toEqual(box)
    expect(pathsOf()[2]!.id).toBe(other)
    expect(strokeOf()!.weight).toEqual({ x: 100, y: 60 })
    undo()
    undo()
    store().applyBatchOutlineOffset(['A', 'B'], 5, { cleanup })
    expect(strokeOf()!.weight).toEqual({ x: 90, y: 50 })
  }
)
