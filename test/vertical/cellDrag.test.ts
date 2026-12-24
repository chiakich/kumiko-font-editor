// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { SceneController } from '@/features/editor/tools/SceneController'
import type { CanvasController } from '@/sceneView/CanvasController'
import { findCellGrip, listCellGrips } from '@/sceneView/cellGrips'
import type { SceneModel } from '@/sceneView/types'
import { useStore } from '@/store'
import { makeFont, makeGlyph } from './verticalTestFont'

vi.stubGlobal(
  'Path2D',
  class {
    moveTo() {}
    lineTo() {}
    closePath() {}
  }
)

const store = () => useStore.getState()
const metrics = () => store().fontData!.glyphs.A.layers!.m.verticalMetrics
const history = () => useStore.temporal.getState()
let canvas: EventTarget & { style: Record<string, string> }
let controller: SceneController
let model: SceneModel
let view: CanvasController

beforeEach(() => {
  const fontData = makeFont([makeGlyph('A', [100, -60, 900, 700])])
  store().loadProjectState('p', 'P', fontData)
  store().setSelectedGlyphId('A')
  history().clear()
  canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    style: {} as Record<string, string>,
  })
  const glyphs = buildPositionedGlyphs({
    activeToolId: 'pointer',
    editLocation: {},
    editorActiveGlyphIndex: 1,
    editorGlyphIds: ['A', 'A', 'A'],
    fontData,
    selectedLayerId: null,
    layerGeometryCache: new Map(),
    isInColumn: true,
  })
  model = { canEdit: true, glyph: glyphs[1], glyphs } as SceneModel
  view = {
    canvas,
    context: { isPointInPath: () => false },
    magnification: 0.5,
    getViewBox: () => ({ xMin: -2000, yMin: -4000, xMax: 2000, yMax: 2000 }),
    localPoint: ({ x, y }: { x: number; y: number }) => ({ x, y }),
    requestUpdate: () => undefined,
  } as unknown as CanvasController
  controller = new SceneController({ canvasController: view, model })
})
afterEach(() => {
  controller.destroy()
  store().closeProjectState()
})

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
const grab = async (side: 0 | 1, move: number, keys = {}) => {
  const grip = listCellGrips(model.glyph!, view)[side]
  const from = [model.glyph!.x + grip.x + 20, model.glyph!.y + grip.y] as const
  send('pointerdown', ...from, keys)
  await settle()
  send('pointermove', from[0], from[1] + move, keys)
  await settle()
  return () => send('pointerup', from[0], from[1] + move, keys)
}

it('moves the cell in one step and leaves the outline', async () => {
  const paths = store().fontData!.glyphs.A.layers!.m.paths
  const release = await grab(0, 40)
  expect(model.glyph!.vertical!.top).toBe(920)
  expect(model.glyphs!.map(({ y }) => y)).toEqual([40, -1000, -1960])
  expect(store().previewGlyphMetrics?.metrics.vertical).toEqual({
    top: 220,
    bottom: 20,
  })
  expect(history().pastStates).toHaveLength(0)
  release()
  await settle()
  expect(metrics()).toEqual({ origin: 920 })
  expect(store().fontData!.glyphs.A.layers!.m.paths).toEqual(paths)
  expect(store().previewGlyphMetrics).toBeNull()
  expect(history().pastStates).toHaveLength(1)
  history().undo()
  expect(metrics()).toBeUndefined()
})

it('stops where the glyph is centred, unless Ctrl is held', async () => {
  // 180 above and 60 below.
  ;(await grab(1, -66))()
  await settle()
  expect(metrics()).toEqual({ origin: 820 })
  history().undo()
  model.glyph!.vertical!.top = 880
  ;(await grab(1, -66, { ctrlKey: true }))()
  await settle()
  expect(metrics()).toEqual({ origin: 814 })
})

it('ignores a click on a grip', async () => {
  ;(await grab(0, 2))()
  await settle()
  expect(metrics()).toBeUndefined()
  expect(model.glyph!.vertical!.top).toBe(880)
})

it('offers no grip that cannot be used', () => {
  const [grip] = listCellGrips(model.glyph!, view)
  const point = { x: grip.x + 5, y: grip.y }
  expect(findCellGrip(model.glyph, view, point)?.side).toBe('top')
  expect(
    findCellGrip({ ...model.glyph!, isEditing: false }, view, point)
  ).toBeNull()
  // On a narrow canvas the grips stay on it.
  const narrow = { ...view, getViewBox: () => ({ xMax: 700 }) } as never
  expect(listCellGrips(model.glyph!, narrow)[0].x).toBeLessThan(700 - 128)
})
