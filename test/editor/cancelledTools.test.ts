import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activeLayer, type GlyphData } from '@/domain'
import { finishDrawing } from '@/features/editor/strokes/strokeState'
import { StrokeTool } from '@/features/editor/strokes/StrokeTool'
import type { BaseTool } from '@/features/editor/tools/BaseTool'
import { KnifeTool } from '@/features/editor/tools/KnifeTool'
import { PenTool } from '@/features/editor/tools/PenTool'
import { EllipseTool, RectangleTool } from '@/features/editor/tools/ShapeTool'
import { makePath, on } from '@/lib/curves/testOutlines'
import { useStore } from '@/store'

const SQUARE = makePath(
  [on(100, 100), on(300, 100), on(300, 300), on(100, 300)],
  true,
  'p'
)
const paths = () =>
  activeLayer(useStore.getState().fontData!.glyphs['A']!).paths

const drag = async (
  Tool: new (canvas: never, controller: never, model: never) => unknown,
  isCancelled: boolean
) => {
  const tool = new Tool(
    {
      canvas: { style: {} },
      localPoint: (point: object) => point,
      magnification: 1,
      requestUpdate: () => undefined,
    } as never,
    {
      hitTestAtPoint: () => ({ type: 'none' }),
      mouseClickMargin: 8,
      selection: new Set(),
      setSelection: () => undefined,
    } as never,
    {
      canEdit: true,
      glyph: { glyphId: 'A', x: 0, y: 0, pointRefs: [] },
    } as never
  ) as BaseTool
  const [first, ...rest] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((step) => ({
    pageX: 50 + step * 40,
    pageY: 200 + step,
    pointerType: 'touch',
    preventDefault: () => undefined,
  }))
  await tool.handleDrag(
    {
      isCancelled,
      done: () => undefined,
      next: async () => rest.shift() as never,
    },
    first as never
  )
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      bezierCurveTo() {}
      quadraticCurveTo() {}
      rect() {}
      ellipse() {}
      closePath() {}
    }
  )
  useStore.getState().loadProjectState('project-a', 'Project A', {
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        layerOrder: ['L'],
        layers: {
          L: {
            id: 'L',
            name: 'L',
            type: 'master',
            associatedMasterId: 'L',
            paths: [SQUARE],
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 400, lsb: 0, rsb: 0 },
          },
        },
      } as unknown as GlyphData,
    },
  })
})
afterEach(() => {
  finishDrawing()
  useStore.getState().closeProjectState()
  vi.unstubAllGlobals()
})

it.each([
  ['knife', KnifeTool],
  ['rectangle', RectangleTool],
  ['ellipse', EllipseTool],
  ['outline pen', PenTool],
  ['stroke', StrokeTool],
])('leaves nothing of what a palm did with the %s', async (_, Tool) => {
  const before = paths()
  await drag(Tool, true)
  expect(paths()).toBe(before)
  expect(useStore.temporal.getState().pastStates).toHaveLength(0)
  await drag(Tool, false)
  expect(paths()).not.toEqual(before)
})
