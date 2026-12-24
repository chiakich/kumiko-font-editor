import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activeLayer, type GlyphData, type PathData } from '@/domain'
import {
  getBrushWeight,
  getNextWeight,
} from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { BrushTool } from '@/features/editor/tools/BrushTool'
import { drawWithFingers, usePenInput } from '@/features/editor/tools/penInput'
import { makePath, off, on, quad } from '@/lib/curves/testOutlines'
import { setIsBrushEven } from '@/lib/preferences/brushPreference'
import { getArea } from '@/lib/strokes/stroke'
import type { PenSample } from '@/lib/writing/samples'
import { drawByHand, HANDS } from '@/lib/writing/testHands'
import { useStore } from '@/store'

const QUADRATIC = makePath(
  [
    on(0, 0),
    off(0, 200),
    off(200, 400),
    off(400, 200),
    quad(400, 0),
    on(200, -50),
  ],
  true,
  'p'
)

const load = (paths: PathData[]) =>
  useStore.getState().loadProjectState('project-a', 'Project A', {
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        layerOrder: ['L', 'M'],
        layers: Object.fromEntries(
          ['L', 'M'].map((id) => [
            id,
            {
              id,
              name: id,
              type: 'master',
              associatedMasterId: id,
              paths: id === 'L' ? paths : [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 1000, lsb: 0, rsb: 0 },
            },
          ])
        ),
      } as unknown as GlyphData,
    },
  })

const glyph = () => useStore.getState().fontData!.glyphs['A']!
const paths = () => activeLayer(glyph()).paths
const history = () => useStore.temporal.getState()

const makeTool = (canEdit = true) => {
  const model = {
    canEdit,
    glyph: { glyphId: 'A', x: 0, y: 0 } as { glyphId: string } | undefined,
    brushPreviewPath: undefined,
  }
  const canvas = {
    canvas: { style: {} },
    localPoint: (point: object) => point,
    magnification: 0.6,
    requestUpdate: () => undefined,
  }
  return {
    model,
    tool: new BrushTool(canvas as never, {} as never, model as never),
  }
}

const draw = async (
  { tool }: ReturnType<typeof makeTool>,
  samples: PenSample[],
  { isCancelled = false, onEnd = () => {} } = {}
) => {
  const events = samples.map(({ x, y, pressure, time }) => ({
    pageX: x,
    pageY: y,
    pressure,
    time,
    pointerType: 'pen',
    preventDefault: () => undefined,
  }))
  const [first, ...rest] = events
  await tool.handleDrag(
    {
      isCancelled,
      done: () => undefined,
      next: async () => {
        const event = rest.shift()
        if (!event) onEnd()
        return event as never
      },
    },
    first as never
  )
}

const press = (share: number) => 0.1 + share * 0.5

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  useStrokeState.setState((state) => ({
    next: { ...state.next, weight: { x: 80, y: 60 } },
  }))
})
afterEach(() => {
  setIsBrushEven(false)
  useStrokeState.setState((state) => ({
    brushed: null,
    next: { ...state.next, weight: null },
  }))
  drawWithFingers()
  useStore.getState().closeProjectState()
  vi.unstubAllGlobals()
})

it('adds a stroke in one step, which is selected', async () => {
  load([])
  await draw(makeTool(), drawByHand(HANDS['橫']!, { pressureAt: press }))
  expect(paths()).toHaveLength(1)
  expect(paths()[0]!.closed).toBe(true)
  expect(useStore.getState().selectedNodeIds).toHaveLength(
    paths()[0]!.nodes.length
  )
  expect(activeLayer(glyph()).metrics.lsb).toBeGreaterThan(50)
  expect(glyph().layers!['M']!.paths).toEqual([])
  expect(usePenInput.getState().hasPressure).toBe(true)
  history().undo()
  expect(paths()).toEqual([])
})

it('takes back both contours of a loop at once', async () => {
  load([])
  await draw(makeTool(), drawByHand(HANDS['loop']!))
  expect(paths()).toHaveLength(2)
  history().undo()
  expect(paths()).toEqual([])
})

it('draws as the glyph is drawn: its curves and its direction', async () => {
  load([QUADRATIC])
  await draw(makeTool(), drawByHand(HANDS['撇']!, { pressureAt: press }))
  const [before, stroke] = paths()
  const kinds = new Set(
    stroke!.nodes.flatMap((node) =>
      node.kind === 'oncurve' ? [node.segmentType] : []
    )
  )
  expect(kinds.has('cubic')).toBe(false)
  expect(kinds.has('quadratic')).toBe(true)
  expect(Math.sign(getArea(stroke!.nodes))).toBe(
    Math.sign(getArea(before!.nodes))
  )
})

it('gets as wide as the pen presses, or not when it is even', async () => {
  load([])
  const samples = drawByHand(HANDS['橫']!, { pressureAt: press, shake: 0 })
  const heightsAt = (path: PathData) =>
    [200, 800].map((x) => {
      const near = path.nodes.filter((node) => Math.abs(node.x - x) < 130)
      const ys = near.map(({ y }) => y)
      return Math.max(...ys) - Math.min(...ys)
    })
  await draw(makeTool(), samples)
  const [thin, thick] = heightsAt(paths()[0]!)
  expect(thick).toBeGreaterThan(thin! + 10)
  setIsBrushEven(true)
  await draw(makeTool(), samples)
  const box = paths()[1]!.nodes.map(({ y }) => y)
  expect(Math.max(...box) - Math.min(...box)).toBeGreaterThan(60)
  expect(Math.max(...box) - Math.min(...box)).toBeLessThan(100)
})

it('keeps its weight from stroke to stroke', async () => {
  load([])
  useStrokeState.setState((state) => ({
    next: { ...state.next, weight: null },
  }))
  const weight = getBrushWeight('A')
  for (const name of ['橫', '豎鉤']) {
    await draw(makeTool(), drawByHand(HANDS[name]!, { pressureAt: press }))
    expect(getBrushWeight('A')).toEqual(weight)
  }
  // A stroke with a weight of its own still goes before that elsewhere.
  useStore.getState().addStroke('A', {
    line: [
      { kind: 'oncurve', x: 100, y: 100 },
      { kind: 'oncurve', x: 500, y: 100 },
    ],
    weight: { x: 33, y: 22 },
    cut: 'square',
    startWeight: 100,
    endWeight: 100,
  })
  expect(getNextWeight('A')).toEqual({ x: 33, y: 22 })
  expect(getBrushWeight('A')).toEqual(weight)
})

it('leaves the glyph alone when nothing was meant or allowed', async () => {
  load([])
  const samples = drawByHand(HANDS['橫']!)
  await draw(makeTool(), samples, { isCancelled: true })
  await draw(makeTool(false), samples)
  const left = makeTool()
  await draw(left, samples, {
    onEnd: () => {
      left.model.glyph = { glyphId: 'B' }
    },
  })
  expect(paths()).toEqual([])
  expect(history().pastStates).toHaveLength(0)
})
