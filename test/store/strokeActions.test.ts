import '@/lib/registerPaper'

import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { drawStroke, keepStroke } from '@/lib/strokes/reshapeStroke'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'
import { listRevertible } from '@/store/masterEdits'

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

// Layers only belong together where there is an axis between them.
const DESIGNSPACE = {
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
  sources: {
    light: { id: 'light', name: 'light', location: { Weight: 0 } },
    bold: { id: 'bold', name: 'bold', location: { Weight: 100 } },
  },
}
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
    ...DESIGNSPACE,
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

const draw = (
  id: string,
  points: Array<[number, number]>,
  more: Partial<Stroke> = {}
): PathData =>
  drawStroke(
    { id, closed: true, nodes: [] },
    {
      ...STROKE,
      weight: { x: 40, y: 40 },
      ...more,
      line: points.map(([x, y]) => ({ x, y, kind: 'oncurve' as const })),
    },
    'cubic'
  )!
const square = (id: string, x: number, y: number, size = 80): PathData => ({
  id,
  closed: true,
  nodes: [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
  ].map(([nodeX, nodeY], index) => ({
    id: `${id}-${index}`,
    x: nodeX!,
    y: nodeY!,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})
const load = (
  light: PathData[],
  bold: PathData[],
  more: GlyphLayerData[] = []
) => {
  const layers = [
    makeLayer('light', light),
    makeLayer('bold', bold),
    ...more,
  ].map((layer) => [layer.id, layer])
  store().loadProjectState('project-b', 'B', {
    ...DESIGNSPACE,
    glyphs: { A: { ...makeGlyph('A'), layers: Object.fromEntries(layers) } },
  })
  store().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
}
const copy = (...ids: string[]) =>
  store().copyStrokes('A', 'light', ids, { bold: { x: 2, y: 2 } })
const LEFT_FALLING: Array<[number, number]> = [
  [500, 800],
  [100, 0],
]
const RIGHT_FALLING: Array<[number, number]> = [
  [500, 800],
  [900, 0],
]

it('adds a stroke next to another one that was drawn in the other master', () => {
  const other = draw('path_zzzzzz', RIGHT_FALLING)
  load([draw('path_aaaaaa', LEFT_FALLING)], [other])
  expect(copy('path_aaaaaa')).toEqual({ changed: ['bold'], blocked: [] })
  const paths = pathsOf('A', 'bold')
  expect(paths).toHaveLength(2)
  expect(paths[0]).toEqual(other)
  expect(readStroke(paths[1]!)!.weight).toEqual({ x: 80, y: 80 })
  expect(steps()).toBe(1)
})

it('copies a stroke only once to where it was moved', () => {
  const at = (x: number): Array<[number, number]> => [
    [x, 800],
    [x + 60, 700],
  ]
  load([draw('path_aaaaaa', at(600))], [draw('path_aaaaaa', at(100))])
  copy('path_aaaaaa')
  expect(pathsOf('A', 'bold')).toHaveLength(2)
  copy('path_aaaaaa')
  copy('path_aaaaaa')
  expect(pathsOf('A', 'bold')).toHaveLength(2)
})

it('adds every stroke where the number of contours comes to agree', () => {
  const others = [square('p0', 0, 0), square('p1', 200, 0)]
  load(
    [
      square('p0', 0, 0),
      draw('path_aaaaaa', LEFT_FALLING),
      draw('path_bbbbbb', RIGHT_FALLING),
    ],
    others
  )
  copy('path_aaaaaa', 'path_bbbbbb')
  const paths = pathsOf('A', 'bold')
  expect(paths.slice(0, 2)).toEqual(others)
  expect(paths.slice(2).map((path) => readStroke(path)!.line)).toEqual(
    pathsOf()
      .slice(1)
      .map((path) => readStroke(path)!.line)
  )
})

it('does not trust the numbers that contours of a file have', () => {
  const level: Array<[number, number]> = [
    [100, 400],
    [900, 400],
  ]
  const upright: Array<[number, number]> = [
    [500, 800],
    [500, 0],
  ]
  const bold = [draw('p0', upright), draw('p1', level)]
  load([draw('p0', level), draw('p1', upright)], bold)
  copy('p0', 'p1')
  expect(pathsOf('A', 'bold').map(({ id }) => id)).toEqual(['p0', 'p1'])
  expect(pathsOf('A', 'bold').map((path) => readStroke(path)!.line)).toEqual(
    bold.map((path) => readStroke(path)!.line)
  )

  const crossing = draw('p0', upright)
  load([draw('p0', level)], [crossing])
  copy('p0')
  const paths = pathsOf('A', 'bold')
  expect(paths[0]).toEqual(crossing)
  expect(paths).toHaveLength(2)
  const ids = paths.flatMap(({ id, nodes }) => [id, ...nodes.map((n) => n.id)])
  expect(new Set(ids).size).toBe(ids.length)
})

it('tells where a contour is in the way', () => {
  const inTheWay = {
    ...draw('p7', LEFT_FALLING, { weight: { x: 80, y: 80 } }),
    stroke: undefined,
  }
  load([draw('path_aaaaaa', LEFT_FALLING)], [inTheWay])
  expect(copy('path_aaaaaa')).toEqual({ changed: [], blocked: ['bold'] })
  expect(pathsOf('A', 'bold')).toEqual([inTheWay])
  expect(steps()).toBe(0)
})

it('never takes a stroke away that is not the same one', () => {
  let seed = 7
  const random = () => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
  const randomPoints = () =>
    Array.from(
      { length: 2 + Math.floor(random() * 2) },
      (): [number, number] => [
        Math.round(random() * 1000),
        Math.round(random() * 1000),
      ]
    )
  let updated = 0
  for (let round = 0; round < 150; round += 1) {
    const isFromFile = random() < 0.5
    const idOf = (index: number, layer: string) =>
      isFromFile ? `p${index}` : `path_${layer}${round}x${index}xxxx`
    const shared = Array.from({ length: Math.floor(random() * 3) }, () => {
      const points = randomPoints()
      return {
        light: points,
        bold: points.map(([x, y]): [number, number] => [x + 8, y - 6]),
      }
    })
    const own = (count: number) =>
      Array.from({ length: count }, () => ({ points: randomPoints() }))
    const list = (layer: 'light' | 'bold') =>
      [
        ...shared.map((stroke) => ({ points: stroke[layer], isShared: true })),
        ...own(1 + Math.floor(random() * 3)),
      ]
        .map((stroke) => ({ ...stroke, isShared: 'isShared' in stroke }))
        .toSorted(() => random() - 0.5)
    const [light, bold] = [list('light'), list('bold')]
    const boldPaths = bold.map(({ points }, at) => draw(idOf(at, 'b'), points))
    const lightPaths = light.map(({ points }, at) =>
      draw(idOf(at, 'a'), points)
    )
    load(lightPaths, boldPaths)
    copy(...lightPaths.map(({ id }) => id))
    const after = pathsOf('A', 'bold')
    bold.forEach(({ isShared }, index) => {
      if (!isShared) expect(after[index]).toEqual(boldPaths[index])
    })
    // Each stroke of the light master is there afterwards.
    const lines = after.map((path) => JSON.stringify(readStroke(path)!.line))
    for (const path of lightPaths) {
      expect(lines).toContain(JSON.stringify(readStroke(path)!.line))
    }
    updated += boldPaths.length + lightPaths.length - after.length
  }
  expect(updated).toBeGreaterThan(50)
})

it('gives layers between masters the same points, but not backups', () => {
  const paths = [
    drawStroke({ id: 'p0', closed: true, nodes: [] }, THIN, 'cubic')!,
  ]
  const between = (id: string, type: GlyphLayerData['type']) => ({
    ...makeLayer(id, paths),
    type,
    associatedMasterId: 'light',
    braceLocation: type === 'brace' ? { Weight: 50 } : null,
  })
  load(paths, paths, [
    between('brace', 'brace'),
    between('bracket', 'bracket'),
    between('backup', 'backup'),
  ])
  store().updateStrokes('A', [
    { pathId: 'p0', stroke: { ...THIN, weight: { x: 160, y: 160 } } },
  ])
  const kinds = kindsOf(pathsOf()[0]!.nodes)
  expect(kinds.length).toBeGreaterThan(paths[0]!.nodes.length)
  for (const id of ['bold', 'brace', 'bracket']) {
    expect(kindsOf(pathsOf('A', id)[0]!.nodes)).toEqual(kinds)
  }
  expect(pathsOf('A', 'backup')).toEqual(paths)
})

it('changes the ends of the same stroke in all masters in one step', () => {
  const id = add(THIN)
  const other = add({ ...STROKE, line: LINE })
  copy(id, other)
  const paths = bothMasters()
  const before = steps()
  store().updateStrokes('A', [
    { pathId: id, stroke: { ...THIN, cut: 'round' } },
  ])
  expectAlike()
  expect(pathsOf('A', 'bold').map((path) => readStroke(path)!.cut)).toEqual([
    'round',
    'square',
  ])
  expect(readStroke(pathsOf('A', 'bold')[0]!)!.weight).toEqual({ x: 80, y: 80 })
  expect(steps()).toBe(before + 1)
  undo()
  expect(bothMasters()).toEqual(paths)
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

const drawThin = (id: string, weight: number) =>
  drawStroke(
    { id, closed: true, nodes: [] },
    { ...THIN, weight: { x: weight, y: weight } },
    'cubic'
  )!

it('repeats an edit of a contour in a master whose strokes have other points', () => {
  const light = [drawThin('p0', 40), square('p1', 0, 0)]
  const bold = [drawThin('x', 160), square('y', 0, 0, 120)]
  expect(kindsOf(light[0]!.nodes)).not.toEqual(kindsOf(bold[0]!.nodes))
  load(light, bold)
  store().deleteSelectedNodes('A', ['p1:p1-2'])
  expect(pathsOf()[1]!.nodes).toHaveLength(3)
  expect(pathsOf('A', 'bold')[1]!.nodes.map(({ id }) => id)).toEqual([
    'y-0',
    'y-1',
    'y-3',
  ])
  expect(pathsOf()[0]).toBe(light[0])
  expect(pathsOf('A', 'bold')[0]).toBe(bold[0])
  expect(readStroke(pathsOf('A', 'bold')[0]!)!.weight.x).toBe(160)
  expect(store().masterEdit!.missedIds).toEqual([])
  expect(steps()).toBe(1)
})

it('leaves the other masters alone when the outline of a stroke is edited', () => {
  const bold = [drawThin('p0', 160), square('p1', 0, 0, 120)]
  load([drawThin('p0', 40), square('p1', 0, 0)], bold)
  store().reversePaths('A', ['p0', 'p1'])
  expect(readStroke(pathsOf()[0]!)!.line).toEqual(S_LINE)
  expect(pathsOf('A', 'bold')).toBe(bold)
  expect(store().masterEdit).toMatchObject({ layers: [], missedIds: ['bold'] })
  store().deleteSelectedNodes('A', [`p0:${pathsOf()[0]!.nodes[1]!.id}`])
  expect(pathsOf('A', 'bold')).toBe(bold)
})

it('says which masters got other ends, and takes them back or leaves them', () => {
  const round = (paths: PathData[]) => ({
    pathId: paths[0]!.id,
    stroke: { ...readStroke(paths[0]!)!, cut: 'round' as const },
  })
  const cutsOf = () => bothMasters().map((path) => readStroke(path)!.cut)
  const light = [drawThin('path_aaaaaa', 40)]
  load(light, [drawThin('path_aaaaaa', 160)])
  store().updateStrokes('A', [round(light)])
  expect(cutsOf()).toEqual(['round', 'round'])
  expect(listRevertible(store()).map(({ id }) => id)).toEqual(['bold'])
  store().revertOtherMasters()
  expect(cutsOf()).toEqual(['round', 'square'])

  setKeepsMastersAlike(false)
  load(light, [drawThin('path_aaaaaa', 160)])
  store().updateStrokes('A', [round(light)])
  setKeepsMastersAlike(true)
  expect(cutsOf()).toEqual(['round', 'square'])
})

it('keeps the centre line of a stroke that a repair turns', () => {
  const path = drawThin('p0', 44)
  const start = path.nodes.findIndex(
    ({ kind }, index) => index > path.nodes.length / 2 && kind === 'oncurve'
  )
  const turned = keepStroke(path, [
    ...path.nodes.slice(start),
    ...path.nodes.slice(0, start),
  ])
  load([drawThin('p0', 40)], [turned])
  expect(store().repairMasters('A')).not.toBeNull()
  const [bold] = pathsOf('A', 'bold')
  expect(bold!.nodes[0]!.id).toBe(path.nodes[0]!.id)
  expect(readStroke(bold!)).toMatchObject({ line: S_LINE, weight: { x: 44 } })
})

it('keeps masters alike when a repair copies a stroke with another weight', () => {
  const thin = drawThin('p0', 40)
  load([thin], [])
  store().repairMasters('A', {
    light: { x: 30, y: 30 },
    bold: { x: 120, y: 120 },
  })
  const kinds = bothMasters().map(({ nodes }) => kindsOf(nodes))
  expect(kinds[0]).not.toEqual(kindsOf(thin.nodes))
  expect(kinds[0]).toEqual(kinds[1])
  expect(bothMasters().map((path) => readStroke(path)!)).toMatchObject([
    { line: S_LINE, weight: { x: 40, y: 40 } },
    { line: S_LINE, weight: { x: 160, y: 160 } },
  ])
  expect(pathsOf()[0]!.id).toBe('p0')
})

// A stroke that was drawn, and one out of a file, where the ids are numbers.
it.each([
  ['path_k3x9q2ab', 60],
  ['path_k3x9q2ab', 100],
  ['p3', 45],
])('still finds the twin of %s after a backup is used as master', (id, by) => {
  const shift = (x: number): Stroke => ({
    ...STROKE,
    line: [
      { kind: 'oncurve', x: 100 + x, y: 300 },
      { kind: 'oncurve', x: 500 + x, y: 300 },
    ],
  })
  const draw = (stroke: Stroke) =>
    drawStroke({ id, closed: true, nodes: [] }, stroke, 'cubic')!
  store().loadProjectState('project-a', 'Project A', {
    ...DESIGNSPACE,
    glyphs: {
      A: {
        ...makeGlyph('A'),
        layers: {
          light: makeLayer('light', [draw(shift(0))]),
          bold: makeLayer('bold', [draw(shift(by))]),
        },
      },
    },
  })
  store().setSelectedGlyphId('A')
  store().createBackupLayer('A')
  const { id: backupId } = Object.values(
    store().fontData!.glyphs.A!.layers!
  ).find(({ type }) => type === 'backup')!
  // Worked on since, so that it is not just the same outline.
  useStore.setState((state) => {
    const { light } = state.fontData!.glyphs.A!.layers!
    light!.paths = [draw(shift(-4))]
  })
  store().promoteBackupToMaster('A', backupId)
  const [path] = pathsOf()
  store().updateStrokes('A', [
    { pathId: path!.id, stroke: { ...readStroke(path!)!, cut: 'round' } },
  ])
  const bold = pathsOf('A', 'bold')[0]!
  expect(readStroke(bold)!.cut).toBe('round')
  expect(bold.nodes).toHaveLength(pathsOf()[0]!.nodes.length)
})
