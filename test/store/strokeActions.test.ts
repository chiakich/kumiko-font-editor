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
