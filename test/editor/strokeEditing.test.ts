// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeLayer,
  type FontData,
  type GlyphLayerData,
  type PathData,
} from '@/domain'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { copyToMasters } from '@/features/editor/strokes/copyToMasters'
import { buildSelectionBox } from '@/features/editor/strokes/selectionBox'
import { handleStrokeKey } from '@/features/editor/strokes/strokeKeys'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { SceneController } from '@/features/editor/tools/SceneController'
import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import { setKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

const BLOCK: PathData = {
  id: 'block',
  closed: true,
  nodes: [
    [700, 600],
    [900, 600],
    [900, 800],
    [700, 800],
  ].map(([x, y], index) => ({
    id: `b${index}`,
    kind: 'oncurve',
    segmentType: 'line',
    x: x!,
    y: y!,
  })),
}

const LEVEL: Stroke = {
  line: [
    { kind: 'oncurve', x: 100, y: 300 },
    { kind: 'oncurve', x: 500, y: 300 },
  ],
  weight: { x: 80, y: 60 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
}

const BENT: Stroke = {
  ...LEVEL,
  line: [...LEVEL.line, { kind: 'oncurve', x: 500, y: 0 }],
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

// Near enough to a path for contours without holes.
class BoxPath {
  xs: number[] = []
  ys: number[] = []
  add(x: number, y: number) {
    this.xs.push(x)
    this.ys.push(y)
  }
  moveTo = this.add
  lineTo = this.add
  bezierCurveTo = (...at: number[]) => this.add(at[4]!, at[5]!)
  quadraticCurveTo = (...at: number[]) => this.add(at[2]!, at[3]!)
  arc() {}
  closePath() {}
  has(x: number, y: number) {
    return (
      x > Math.min(...this.xs) &&
      x < Math.max(...this.xs) &&
      y > Math.min(...this.ys) &&
      y < Math.max(...this.ys)
    )
  }
}

const store = () => useStore.getState()
const glyphA = () => store().fontData!.glyphs['A']!
const paths = () => activeLayer(glyphA()).paths
const strokes = () => paths().flatMap((path) => readStroke(path) ?? [])
const line = () =>
  strokes()
    .at(-1)!
    .line.map(({ x, y }) => [x, y])
const steps = () => useStore.temporal.getState().pastStates.length
const undo = () => useStore.temporal.getState().undo()

const setUp = (toolId: 'pointer' | 'stroke' | 'pen', canEdit = true) => {
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    style: {},
  })
  const model = { canEdit } as unknown as SceneModel
  const controller = new SceneController({
    canvasController: {
      canvas,
      context: {
        isPointInPath: (path: BoxPath, x: number, y: number) => path.has(x, y),
      },
      canvasPoint: (point: { x: number; y: number }) => point,
      localPoint: (point: { x: number; y: number }) => point,
      magnification: 1,
      requestUpdate: () => undefined,
    } as unknown as CanvasController,
    model,
    onSelectionChange: (selection) =>
      store().setSelectedNodeIds(
        parsePointSelection(selection).flatMap((index) => {
          const ref = model.glyph?.pointRefs?.[index]
          return ref ? [`${ref.pathId}:${ref.nodeId}`] : []
        })
      ),
    onCommitNodePositions: (id, updates) =>
      store().updateNodePositions(id, updates),
  })
  controller.setActiveTool(toolId)
  // What the canvas does after each change.
  const sync = () => {
    model.glyph = buildPositionedGlyphs({
      activeToolId: toolId,
      editLocation: {},
      editorActiveGlyphIndex: 0,
      editorGlyphIds: ['A'],
      fontData: store().fontData,
      selectedLayerId: null,
      layerGeometryCache: new Map(),
    })[0]!
    model.glyphs = [model.glyph]
    const selected = new Set(store().selectedNodeIds)
    model.selection = new Set(
      model.glyph.pointRefs!.flatMap(({ pathId, nodeId }, index) =>
        selected.has(`${pathId}:${nodeId}`) ? [`point/${index}`] : []
      )
    )
    controller.selection = model.selection
    model.selectionTransformBounds = buildSelectionBox(
      model,
      parsePointSelection(model.selection)
    )
  }
  sync()
  cleanUps.push(useStore.subscribe(sync), () => controller.destroy())

  const send = async (type: string, x: number, y: number, keys = {}) => {
    canvas.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        button: 0,
        clientX: x,
        clientY: y,
        isPrimary: true,
        pageX: x,
        pageY: y,
        pointerId: 1,
        pointerType: 'mouse',
        ...keys,
      })
    )
    await new Promise((resolve) => setTimeout(resolve))
  }
  const drag = async (points: Array<[number, number]>, keys = {}) => {
    await send('pointerdown', ...points[0]!, keys)
    for (const point of points.slice(1))
      await send('pointermove', ...point, keys)
    await send('pointerup', ...points.at(-1)!, keys)
  }
  return {
    model,
    controller,
    send,
    drag,
    click: (x: number, y: number, keys = {}) => drag([[x, y]], keys),
  }
}

const press = (key: string, toolId = 'pointer', keys = {}) =>
  handleStrokeKey(new KeyboardEvent('keydown', { key, ...keys }), 'A', toolId)

let cleanUps: Array<() => void> = []

const load = (light: PathData[] = [BLOCK]) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layerOrder: ['light', 'bold'],
        layers: { light: makeLayer('light', light), bold: makeLayer('bold') },
      },
    },
  } as FontData)
  store().setSelectedGlyphId('A')
}

beforeEach(() => {
  vi.stubGlobal('Path2D', BoxPath)
  setKeepsStrokeWeight(false)
  load()
  useStrokeState.setState({
    next: { weight: { x: 80, y: 60 }, cut: 'square' },
    fontWeights: null,
    activePoint: null,
    drawing: null,
  })
  useStore.temporal.getState().clear()
})
afterEach(() => {
  cleanUps.forEach((cleanUp) => cleanUp())
  cleanUps = []
  store().closeProjectState()
  vi.unstubAllGlobals()
})

describe('with the pointer', () => {
  it('selects all of a stroke with a click on its edge', async () => {
    store().addStroke('A', LEVEL)
    store().setSelectedNodeIds([])
    const { click } = setUp('pointer')
    await click(250, 330)
    expect(store().selectedNodeIds).toHaveLength(4)
    await click(350, 330, { metaKey: true })
    expect(store().selectedNodeIds).toHaveLength(0)
  })

  it('takes back a point that is dragged with Escape', async () => {
    store().addStroke('A', LEVEL)
    const { send, model } = setUp('pointer')
    const before = steps()
    const escape = () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await send('pointerdown', 500, 300)
    await send('pointermove', 550, 250)
    const shown = model.glyph
    escape()
    expect(model.glyph).not.toBe(shown)
    const still = model.glyph
    await send('pointermove', 600, 200)
    expect(model.glyph).toBe(still)
    await send('pointerup', 600, 200)
    expect(line()).toEqual([
      [100, 300],
      [500, 300],
    ])
    expect(steps()).toBe(before)
  })

  it('moves an end of the centre line and keeps the weight', async () => {
    store().addStroke('A', LEVEL)
    const { drag } = setUp('pointer')
    const before = steps()
    await drag([
      [500, 300],
      [550, 250],
      [600, 200],
    ])
    expect(line()).toEqual([
      [100, 300],
      [600, 200],
    ])
    expect(strokes()[0]!.weight).toEqual(LEVEL.weight)
    expect(steps()).toBe(before + 1)
    undo()
    expect(line()[1]).toEqual([500, 300])
  })

  it('locks the end to level with Shift', async () => {
    store().addStroke('A', LEVEL)
    const { drag } = setUp('pointer')
    await drag(
      [
        [500, 300],
        [640, 250],
      ],
      { shiftKey: true }
    )
    expect(line()[1]).toEqual([640, 300])
  })

  it('moves the whole stroke when its inside is dragged', async () => {
    store().addStroke('A', LEVEL)
    store().setSelectedNodeIds([])
    const { drag } = setUp('pointer')
    await drag([
      [200, 310],
      [250, 360],
    ])
    expect(line()).toEqual([
      [150, 350],
      [550, 350],
    ])
    expect(store().selectedNodeIds).toHaveLength(4)
  })

  it('changes only the weight that shows with the weight handle', async () => {
    store().addStroke('A', LEVEL)
    const { drag } = setUp('pointer')
    await drag([
      [300, 330],
      [300, 340],
    ])
    expect(strokes()[0]!.weight).toEqual({ x: 80, y: 80 })
    expect(line()).toEqual([
      [100, 300],
      [500, 300],
    ])
  })

  it('bends a straight stroke by its middle', async () => {
    store().addStroke('A', LEVEL)
    const { drag } = setUp('pointer')
    await drag([
      [300, 300],
      [300, 400],
    ])
    expect(strokes()[0]!.line.map(({ kind }) => kind)).toEqual([
      'oncurve',
      'offcurve',
      'offcurve',
      'oncurve',
    ])
    expect(store().selectedNodeIds).toHaveLength(paths().at(-1)!.nodes.length)
  })

  it('drags the box of a stroke without making it thicker', async () => {
    store().addStroke('A', BENT)
    const { model, drag } = setUp('pointer')
    const { xMin, yMin } = model.selectionTransformBounds!
    await drag([
      [xMin, yMin],
      [xMin - 100, yMin - 50],
    ])
    expect(strokes()[0]!.weight).toEqual(BENT.weight)
    expect(line()).toEqual([
      [0, 300],
      [500, 300],
      [500, -50],
    ])
  })

  it('keeps the weight of other contours too when that is set', async () => {
    setKeepsStrokeWeight(true)
    store().addStroke('A', BENT)
    store().setSelectedNodeIds(
      paths().flatMap(({ id, nodes }) => nodes.map((n) => `${id}:${n.id}`))
    )
    const { model, drag } = setUp('pointer')
    const { xMin, yMin, xMax } = model.selectionTransformBounds!
    const before = steps()
    await drag([
      [xMin, yMin],
      [xMin - (xMax - xMin), yMin],
    ])
    expect(strokes()).toHaveLength(1)
    expect(strokes()[0]!.weight).toEqual(BENT.weight)
    expect(steps()).toBe(before + 1)
  })

  it('takes a drag back when the glyph changes under it', async () => {
    store().addStroke('A', LEVEL)
    const { send } = setUp('pointer')
    await send('pointerdown', 500, 300)
    await send('pointermove', 600, 200)
    undo()
    await send('pointermove', 650, 200)
    await send('pointerup', 650, 200)
    expect(strokes()).toHaveLength(0)
    expect(paths()).toHaveLength(1)
  })

  it('adds a point with a double click and removes it with a key', async () => {
    store().addStroke('A', LEVEL)
    const { click } = setUp('pointer')
    await click(200, 300)
    await click(200, 300)
    expect(line()).toEqual([
      [100, 300],
      [200, 300],
      [500, 300],
    ])
    expect(press('ArrowUp')).toBe(true)
    expect(line()[1]).toEqual([200, 301])
    expect(press('Delete')).toBe(true)
    expect(line()).toHaveLength(2)
    expect(press('Delete')).toBe(false)
  })

  it('makes a corner smooth with a double click', async () => {
    store().addStroke('A', BENT)
    const { click } = setUp('pointer')
    await click(500, 300)
    await click(500, 300)
    expect(strokes()[0]!.line).toHaveLength(7)
    expect(strokes()[0]!.line[3]).toMatchObject({
      x: 500,
      y: 300,
      smooth: true,
    })
  })

  it('leaves a corner alone under a finger, which has buttons for it', async () => {
    store().addStroke('A', BENT)
    const { click } = setUp('pointer')
    await click(500, 300, { pointerType: 'touch' })
    await click(500, 300, { pointerType: 'touch' })
    expect(strokes()[0]!.line).toEqual(BENT.line)
    expect(useStrokeState.getState().activePoint).toMatchObject({ index: 1 })
  })

  it('straightens a curve when one of its handles is removed', async () => {
    store().addStroke('A', {
      ...LEVEL,
      line: [
        { kind: 'oncurve', x: 100, y: 300 },
        { kind: 'offcurve', x: 200, y: 450 },
        { kind: 'offcurve', x: 400, y: 450 },
        { kind: 'oncurve', x: 500, y: 300 },
      ],
    })
    const { click } = setUp('pointer')
    await click(200, 450)
    expect(press('Backspace')).toBe(true)
    expect(line()).toEqual([
      [100, 300],
      [500, 300],
    ])
  })

  it('forgets the clicked point after undo changed the line', async () => {
    store().addStroke('A', LEVEL)
    const { click } = setUp('pointer')
    await click(200, 300)
    await click(200, 300)
    expect(line()).toHaveLength(3)
    undo()
    expect(press('ArrowUp')).toBe(false)
  })

  it('leaves everything alone where nothing can be edited', async () => {
    store().addStroke('A', LEVEL)
    const before = paths()
    const { drag } = setUp('pointer', false)
    await drag([
      [500, 300],
      [600, 200],
    ])
    expect(paths()).toBe(before)
  })
})

it('shows the pen all points of the outline', () => {
  store().addStroke('A', LEVEL)
  const { controller } = setUp('pen')
  expect(controller.hitTestAtPoint({ x: 100, y: 270 }, 5)).toMatchObject({
    type: 'point',
    selection: new Set(['point/4']),
  })
})

describe('writing a stroke', () => {
  it('makes a straight stroke with one drag, in one step', async () => {
    const { drag } = setUp('stroke')
    await drag([
      [100, 300],
      [200, 303],
      [300, 298],
      [500, 304],
    ])
    expect(line()).toEqual([
      [100, 300],
      [500, 300],
    ])
    expect(strokes()[0]!.weight).toEqual({ x: 80, y: 60 })
    expect(steps()).toBe(1)
    expect(activeLayer(glyphA()).id).toBe('light')
    expect(glyphA().layers!.bold!.paths).toEqual([])
  })

  it('takes points one by one until Enter', async () => {
    const { click } = setUp('stroke')
    await click(100, 300)
    expect(strokes()).toHaveLength(0)
    await click(500, 310)
    await click(495, 50)
    expect(line()).toEqual([
      [100, 300],
      [500, 300],
      [500, 50],
    ])
    expect(steps()).toBe(2)
    expect(press('Enter', 'stroke')).toBe(true)
    await click(200, 100)
    expect(line()).toHaveLength(3)
  })

  it('goes on after undo took the last point back', async () => {
    const { click } = setUp('stroke')
    await click(100, 300)
    await click(500, 300)
    await click(500, 50)
    undo()
    await click(700, 300)
    expect(line()).toEqual([
      [100, 300],
      [500, 300],
      [700, 300],
    ])
  })

  it('begins anew when undo took the whole stroke back', async () => {
    const { click } = setUp('stroke')
    await click(100, 300)
    await click(500, 300)
    undo()
    await click(700, 300)
    expect(strokes()).toHaveLength(0)
    await click(700, 100)
    expect(line()).toEqual([
      [700, 300],
      [700, 100],
    ])
  })

  it('takes the last point back with a key', async () => {
    const { click } = setUp('stroke')
    await click(100, 300)
    await click(500, 300)
    await click(500, 50)
    expect(press('Backspace', 'stroke')).toBe(true)
    expect(line()).toHaveLength(2)
    // The first two points are the stroke itself, which is selected.
    expect(press('Backspace', 'stroke')).toBe(false)
  })

  it('ends with a click on the last point', async () => {
    const { click } = setUp('stroke')
    await click(100, 300)
    await click(500, 300)
    await click(502, 301)
    expect(useStrokeState.getState().drawing).toBeNull()
    expect(line()).toHaveLength(2)
  })

  it('draws nothing where nothing can be edited', async () => {
    const { drag } = setUp('stroke', false)
    await drag([
      [100, 300],
      [500, 300],
    ])
    expect(strokes()).toHaveLength(0)
  })
})

it('puts strokes into the other masters and updates them there', async () => {
  const id = store().addStroke('A', LEVEL)!
  useStrokeState.setState({
    fontWeights: { light: { x: 40, y: 30 }, bold: { x: 80, y: 45 } },
  })
  const boldPaths = () => glyphA().layers!.bold!.paths
  const before = steps()
  await copyToMasters(glyphA(), [id])
  expect(readStroke(boldPaths()[0]!)!.weight).toEqual({ x: 160, y: 90 })
  expect(steps()).toBe(before + 1)

  const line = [
    ...LEVEL.line.slice(0, -1),
    { kind: 'oncurve' as const, x: 400, y: 340 },
    { kind: 'oncurve' as const, x: 500, y: 380 },
  ]
  store().updateStrokes('A', [{ pathId: id, stroke: { ...LEVEL, line } }])
  await copyToMasters(glyphA(), [id])
  expect(boldPaths()).toHaveLength(1)
  expect(readStroke(boldPaths()[0]!)).toMatchObject({
    line,
    weight: { x: 160, y: 90 },
  })
})

it('gives a layer between masters a weight between theirs', async () => {
  const axis = {
    name: 'Weight',
    label: 'Weight',
    tag: 'wght',
    minValue: 0,
    defaultValue: 0,
    maxValue: 100,
  }
  const layers = {
    light: makeLayer('light'),
    bold: makeLayer('bold'),
    brace: {
      ...makeLayer('brace'),
      type: 'brace' as const,
      associatedMasterId: 'light',
      braceLocation: { Weight: 25 },
    },
    backup: { ...makeLayer('backup'), type: 'backup' as const },
  }
  store().loadProjectState('project-c', 'C', {
    axes: { axes: [axis], mappings: [] },
    sources: {
      light: { id: 'light', name: 'light', location: { Weight: 0 } },
      bold: { id: 'bold', name: 'bold', location: { Weight: 100 } },
    },
    glyphs: { A: { id: 'A', name: 'A', activeLayerId: 'light', layers } },
  })
  store().setSelectedGlyphId('A')
  useStrokeState.setState({
    fontWeights: { light: { x: 40, y: 30 }, bold: { x: 80, y: 60 } },
  })
  const id = store().addStroke('A', LEVEL)!
  await copyToMasters(glyphA(), [id])
  const weightIn = (layer: string) =>
    glyphA().layers![layer]!.paths.map((path) => readStroke(path)!.weight)
  expect(weightIn('bold')).toEqual([{ x: 160, y: 120 }])
  expect(weightIn('brace')).toEqual([{ x: 100, y: 75 }])
  expect(weightIn('backup')).toEqual([])
})
