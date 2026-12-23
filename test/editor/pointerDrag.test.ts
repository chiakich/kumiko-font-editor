import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VarPackedPath } from '@/font/VarPackedPath'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { Point, SceneModel } from '@/sceneView/SceneView'
import { SceneController } from '@/features/editor/tools/SceneController'

const on = (x: number, y: number, smooth = false): Point => ({
  x,
  y,
  type: 'onCurve',
  smooth,
})
const off = (x: number, y: number): Point => ({ x, y, type: 'offCurveCubic' })

const BOX = [on(203, 200), on(403, 200), on(403, 300), on(203, 300)]
// Handles at 2 and 4 belong to the smooth node 3.
const CURVE = [
  on(100, 100),
  off(100, 200),
  off(200, 303),
  on(303, 303, true),
  off(400, 303),
  off(500, 200),
  on(500, 100),
]

const makeCanvas = () =>
  Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    style: {},
  })

let canvas: ReturnType<typeof makeCanvas>
let controller: SceneController
let model: SceneModel
let committed: Record<string, { x: number; y: number }>

const open = (points: Point[], magnification = 1) => {
  committed = {}
  canvas = makeCanvas()
  model = {
    canEdit: true,
    activeToolIdentifier: 'pointer',
    lineMetricsHorizontalLayout: {
      ascender: { value: 880 },
      descender: { value: -120 },
    },
    glyph: {
      glyphId: 'A',
      x: 0,
      y: 0,
      glyph: {
        path: VarPackedPath.fromUnpackedContours([{ points, isClosed: true }]),
        xAdvance: 1000,
      },
      pointRefs: points.map((_, index) => ({
        pathId: 'p',
        nodeId: String(index),
      })),
    },
  } as unknown as SceneModel
  controller = new SceneController({
    canvasController: {
      canvas,
      magnification,
      localPoint: ({ x, y }: Point) => ({ x, y }),
      requestUpdate: () => undefined,
    } as unknown as CanvasController,
    model,
    onCommitNodePositions: (_glyphId, updates) => {
      for (const { nodeId, newPos } of updates) {
        committed[nodeId] = {
          x: Math.round(newPos.x),
          y: Math.round(newPos.y),
        }
      }
    },
  })
}

interface Keys {
  id?: string
  altKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
}

const send = (type: string, [x, y]: [number, number], keys: Keys = {}) =>
  canvas.dispatchEvent(
    Object.assign(new Event(type, { cancelable: true }), {
      altKey: false,
      button: 0,
      clientX: x,
      clientY: y,
      ctrlKey: false,
      isPrimary: true,
      metaKey: false,
      pageX: x,
      pageY: y,
      pointerId: 1,
      pointerType: 'mouse',
      shiftKey: false,
      ...keys,
    })
  )
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const drag = async (
  from: [number, number],
  to: [number, number],
  keys: Keys = {}
) => {
  send('pointerdown', from)
  await settle()
  send('pointermove', to, keys)
  await settle()
  const { path } = model.glyph!.glyph
  const shown = [...path.iterPoints()].map(({ x, y }) => ({ x, y }))
  const guides = model.alignmentGuides
  send('pointerup', to, keys)
  await settle()
  for (const [index, position] of Object.entries(committed)) {
    expect(position).toEqual(shown[Number(index)])
  }
  return { shown, guides }
}
const select = (...indices: number[]) =>
  controller.setSelection(new Set(indices.map((index) => `point/${index}`)))

beforeEach(() => open(BOX))
afterEach(() => controller.destroy())

describe('dragging nodes', () => {
  it('keeps to one direction while Shift is held', async () => {
    await drag([203, 200], [143, 217], { shiftKey: true })
    expect(committed[0]).toEqual({ x: 143, y: 200 })
    open(BOX)
    await drag([203, 200], [213, 151], { shiftKey: true })
    expect(committed[0]).toEqual({ x: 203, y: 151 })
  })

  it('does not snap out of the locked direction', async () => {
    open([on(100, 100), on(400, 104), on(400, 300)])
    await drag([100, 100], [150, 100], { shiftKey: true })
    expect(committed[0]).toEqual({ x: 150, y: 100 })
  })

  it('snaps to the baseline, the metric lines and the edges', async () => {
    const { guides } = await drag([203, 200], [150, 5])
    expect(committed[0]).toEqual({ x: 150, y: 0 })
    expect(guides).toEqual([{ x1: 0, y1: 0, x2: 1000, y2: 0 }])
    open(BOX)
    await drag([403, 300], [995, 876])
    expect(committed[2]).toEqual({ x: 1000, y: 880 })
  })

  it('snaps to other nodes, unless Ctrl is held', async () => {
    await drag([203, 200], [398, 150])
    expect(committed[0]).toEqual({ x: 403, y: 150 })
    open(BOX)
    const { guides } = await drag([203, 200], [398, 150], { ctrlKey: true })
    expect(committed[0]).toEqual({ x: 398, y: 150 })
    expect(guides).toEqual([])
  })

  it('moves in single units at a high zoom', async () => {
    open(BOX, 12)
    await drag([203, 200], [207, 203], { ctrlKey: true })
    expect(committed[0]).toEqual({ x: 207, y: 203 })
  })
})

describe('dragging a handle', () => {
  beforeEach(() => {
    open(CURVE)
    select(3)
  })

  it('puts it straight beside its node while Shift is held', async () => {
    await drag([400, 303], [440, 330], { shiftKey: true })
    expect(committed[4]).toEqual({ x: 440, y: 303 })
    expect(committed[2]).toEqual({ x: 200, y: 303 })
  })

  it('can go straight up from its node while Shift is held', async () => {
    await drag([400, 303], [320, 400], { shiftKey: true })
    expect(committed[4]).toEqual({ x: 303, y: 400 })
    expect(committed[2]).toEqual({ x: 303, y: 200 })
  })

  it('lines up with its node and with nothing else', async () => {
    await drag([400, 303], [495, 298])
    expect(committed[4]).toEqual({ x: 495, y: 303 })
  })
})

describe('scaling the selection box', () => {
  const dragCorner = async (to: [number, number], keys: Keys) => {
    select(0, 1, 2, 3)
    send('pointermove', [600, 600])
    const corner = model.selectionTransformBounds!.handles.find(
      ({ id }) => id === keys.id
    )!
    await drag([corner.x, corner.y], to, keys)
    const xs = Object.values(committed).map(({ x }) => x)
    const ys = Object.values(committed).map(({ y }) => y)
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }

  it('keeps the proportions while Shift is held', async () => {
    expect(await dragCorner([603, 310], { id: 'ne', shiftKey: true })).toEqual([
      203, 200, 603, 400,
    ])
    open(BOX)
    expect(await dragCorner([603, 250], { id: 'e', shiftKey: true })).toEqual([
      203, 150, 603, 350,
    ])
  })

  it('scales from the centre with Alt, also together with Shift', async () => {
    expect(await dragCorner([503, 300], { id: 'e', altKey: true })).toEqual([
      103, 200, 503, 300,
    ])
    open(BOX)
    expect(
      await dragCorner([503, 300], { id: 'ne', altKey: true, shiftKey: true })
    ).toEqual([103, 150, 503, 350])
  })

  it('stretches freely without a key', async () => {
    expect(await dragCorner([603, 310], { id: 'ne' })).toEqual([
      203, 200, 603, 310,
    ])
  })
})
