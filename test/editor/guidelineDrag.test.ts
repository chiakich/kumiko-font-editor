// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { VarPackedPath } from '@/font/VarPackedPath'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { Point, SceneModel } from '@/sceneView/SceneView'
import type { GuidelineData } from '@/sceneView/types'
import { SceneController } from '@/features/editor/tools/SceneController'

vi.stubGlobal(
  'Path2D',
  class {
    moveTo() {}
    lineTo() {}
    closePath() {}
  }
)

const on = (x: number, y: number): Point => ({ x, y, type: 'onCurve' })
const BOX = [on(200, 200), on(400, 200), on(400, 300), on(200, 300)]

const makeCanvas = () =>
  Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    style: {} as Record<string, string>,
  })

const onMoveGuideline = vi.fn()
const onSelectGuideline = vi.fn()
const onCommitNodePositions = vi.fn()
let canvas: ReturnType<typeof makeCanvas>
let controller: SceneController
let model: SceneModel

const open = (guidelines: GuidelineData[], canEdit = true, x = 0) => {
  canvas = makeCanvas()
  model = {
    canEdit,
    glyph: {
      glyphId: 'A',
      x,
      y: 0,
      glyph: {
        path: VarPackedPath.fromUnpackedContours([
          { points: BOX, isClosed: true },
        ]),
        xAdvance: 1000,
        guidelines,
      },
      pointRefs: BOX.map((_, index) => ({
        pathId: 'p',
        nodeId: String(index),
      })),
    },
  } as unknown as SceneModel
  controller = new SceneController({
    canvasController: {
      canvas,
      context: {
        isPointInPath: (_: Path2D, x: number, y: number) =>
          x > 200 && x < 400 && y > 200 && y < 300,
      },
      magnification: 1,
      canvasPoint: (point: { x: number; y: number }) => point,
      localPoint: ({ x, y }: Point) => ({ x, y }),
      requestUpdate: () => undefined,
    } as unknown as CanvasController,
    model,
    onCommitNodePositions,
    onMoveGuideline,
    onSelectGuideline,
  })
}
const send = (type: string, x: number, y: number, keys = {}) =>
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
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const drag = async (
  from: [number, number],
  to: [number, number],
  keys = {}
) => {
  send('pointerdown', ...from, keys)
  await settle()
  send('pointermove', ...to, keys)
  await settle()
  send('pointerup', ...to, keys)
  await settle()
}

afterEach(() => {
  controller.destroy()
  vi.clearAllMocks()
})

const guide = (id: string, place: Partial<GuidelineData>): GuidelineData => ({
  id,
  scope: 'font',
  x: 0,
  y: 0,
  angle: 0,
  ...place,
})

it('moves a guide across itself and commits once', async () => {
  open([guide('h', { y: 500 }), guide('v', { x: 700, angle: 90 })])
  await drag([50, 503], [90, 540.4])
  expect(onMoveGuideline.mock.calls).toEqual([
    ['A', { scope: 'font', id: 'h' }, { x: 0, y: 537 }],
  ])
  expect(model.draggedGuideline).toBeUndefined()
  await drag([698, 800], [688, 850])
  expect(onMoveGuideline.mock.lastCall![2]).toEqual({ x: 690, y: 0 })
})

it('shows the guide where it is dragged', async () => {
  open([guide('h', { y: 500 })])
  send('pointerdown', 50, 500)
  await settle()
  send('pointermove', 50, 520)
  await settle()
  expect(model.draggedGuideline).toMatchObject({ id: 'h', y: 520 })
  expect(onMoveGuideline).not.toHaveBeenCalled()
  send('pointerup', 50, 520)
  await settle()
})

it('takes a guide back with Escape', async () => {
  open([guide('h', { y: 500 })])
  send('pointerdown', 50, 500)
  await settle()
  send('pointermove', 50, 520)
  await settle()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  send('pointermove', 50, 560)
  await settle()
  expect(model.draggedGuideline).toBeUndefined()
  send('pointerup', 50, 560)
  await settle()
  expect(onMoveGuideline).not.toHaveBeenCalled()
})

it('counts from the glyph, not from the start of the line', async () => {
  open([guide('v', { x: 700, angle: 90 })], true, 1000)
  await drag([1700, 800], [1720, 800])
  expect(onMoveGuideline.mock.lastCall![2]).toEqual({ x: 720, y: 0 })
})

it('takes a node, a handle or a segment before the guide below it', async () => {
  open([guide('h', { y: 200 })])
  await drag([201, 201], [231, 241])
  expect(onMoveGuideline).not.toHaveBeenCalled()
  expect(onCommitNodePositions).toHaveBeenCalledOnce()
  open([guide('h', { y: 200 })])
  await drag([300, 200], [300, 240])
  expect(onMoveGuideline).not.toHaveBeenCalled()
})

it('selects a locked guide but never moves it', async () => {
  open([guide('h', { y: 500, locked: true })])
  await drag([50, 500], [50, 560])
  expect(onMoveGuideline).not.toHaveBeenCalled()
  send('pointerdown', 50, 500)
  send('pointerup', 50, 500)
  await settle()
  expect(onSelectGuideline).toHaveBeenLastCalledWith({
    scope: 'font',
    id: 'h',
  })
  expect(onMoveGuideline).not.toHaveBeenCalled()
})

it('prefers a guide that can move to a locked one in the same place', async () => {
  open([
    guide('locked', { y: 500, locked: true }),
    guide('free', { y: 502, scope: 'glyph' }),
  ])
  await drag([50, 500], [50, 520])
  expect(onMoveGuideline.mock.lastCall![1]).toEqual({
    scope: 'glyph',
    id: 'free',
  })
})

it('does nothing to guides in a read-only view', async () => {
  open([guide('h', { y: 500 })], false)
  await drag([50, 500], [50, 520])
  expect(onMoveGuideline).not.toHaveBeenCalled()
  expect(onSelectGuideline).not.toHaveBeenCalled()
})

it('lets the drag of a node snap to guides', async () => {
  open([guide('h', { y: 500 }), guide('a', { x: 600, y: 0, angle: 45 })])
  await drag([200, 200], [250, 496])
  const [[, updates]] = onCommitNodePositions.mock.calls
  expect(updates[0].newPos).toEqual({ x: 250, y: 500 })
  // Only while the guides are shown.
  open([])
  await drag([200, 200], [250, 496])
  expect(onCommitNodePositions.mock.lastCall![1][0].newPos.y).toBe(496)
})

it('starts a marquee inside a contour unless the guide is selected', async () => {
  const ref = { scope: 'font' as const, id: 'v', ownerId: 'light' }
  const line = guide('v', { x: 300, angle: 90, ownerId: 'light' })
  open([line])
  await drag([301, 250], [340, 280])
  expect(onMoveGuideline).not.toHaveBeenCalled()

  open([line])
  send('pointerdown', 301, 250)
  send('pointerup', 301, 250)
  await settle()
  expect(onSelectGuideline).toHaveBeenLastCalledWith(ref)

  open([line])
  model.selectedGuideline = ref
  await drag([301, 250], [341, 280])
  expect(onMoveGuideline.mock.calls).toEqual([['A', ref, { x: 340, y: 0 }]])

  // The same id in another master is another guide.
  open([line])
  model.selectedGuideline = { ...ref, ownerId: 'bold' }
  await drag([301, 250], [341, 280])
  expect(onMoveGuideline).toHaveBeenCalledOnce()
})

it('forgets the guide below the pointer when that leaves the canvas', async () => {
  open([guide('h', { y: 500 })])
  send('pointermove', 50, 500)
  await settle()
  expect(model.hoveredGuideline).toMatchObject({ id: 'h' })
  send('pointerleave', 50, 500)
  expect(model.hoveredGuideline).toBeNull()
})

it('puts nodes with decimals exactly on straight guides', async () => {
  open([
    guide('h', { y: 500.5 }),
    guide('v', { x: 600.25, angle: 90 }),
    guide('a', { x: 0, y: 0, angle: 40 }),
  ])
  await drag([200, 200], [598, 497])
  const place = () => onCommitNodePositions.mock.lastCall![1][0].newPos
  expect(place()).toEqual({ x: 600.25, y: 500.5 })
  // Along the slanted guide to the straight one, in whole units on it.
  open([guide('h', { y: 500.5 }), guide('a', { x: 0, y: 0, angle: 40 })])
  await drag([200, 200], [595, 498])
  expect(place()).toEqual({ x: 596, y: 500.5 })
})
