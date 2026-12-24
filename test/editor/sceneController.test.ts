import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import type { BaseTool, ToolEvent } from '@/features/editor/tools/BaseTool'
import { SceneController } from '@/features/editor/tools/SceneController'

interface Stroke {
  start: ToolEvent
  moves: Array<[number, number]>
  hasEnded: boolean
}

const makeCanvas = () =>
  Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
  })

const POINTS = [
  { x: 100, y: 100, index: 0, type: 'onCurve' },
  { x: 108, y: 100, index: 1, type: 'onCurve' },
]

const modelOf = (glyphId: string, x = 0) =>
  ({
    glyph: {
      glyphId,
      x,
      y: 0,
      glyph: { path: { numContours: 0, iterPoints: () => POINTS.values() } },
    },
  }) as unknown as SceneModel

describe('SceneController pointers', () => {
  let canvas: ReturnType<typeof makeCanvas>
  let controller: SceneController
  let model: SceneModel
  let strokes: Stroke[]
  let time: number

  const send = (
    type: string,
    pointerType: string,
    pointerId: number,
    x: number,
    y: number
  ) =>
    canvas.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        button: 0,
        clientX: x,
        clientY: y,
        isPrimary: true,
        pageX: x,
        pageY: y,
        pointerId,
        pointerType,
      })
    )
  const click = (x: number, y: number) => {
    send('pointerdown', 'mouse', 1, x, y)
    send('pointerup', 'mouse', 1, x, y)
  }
  const tapCounts = () => strokes.map((stroke) => stroke.start.myTapCount)

  beforeEach(() => {
    vi.useFakeTimers()
    time = 1000
    vi.spyOn(Event.prototype, 'timeStamp', 'get').mockImplementation(() => time)
    canvas = makeCanvas()
    model = modelOf('A')
    strokes = []
    controller = new SceneController({
      canvasController: {
        canvas,
        isTouching: false,
        canvasPoint: (point: { x: number; y: number }) => point,
        localPoint: (point: { x: number; y: number }) => point,
        magnification: 1,
        pinch: () => undefined,
        requestUpdate: () => undefined,
      } as unknown as CanvasController,
      model,
    })
    const recorder = {
      activate: () => undefined,
      deactivate: () => undefined,
      handleHover: () => undefined,
      handleDrag: async (
        stream: { next: () => Promise<ToolEvent | undefined> },
        start: ToolEvent
      ) => {
        const stroke: Stroke = { start, moves: [], hasEnded: false }
        strokes.push(stroke)
        for (;;) {
          const event = await stream.next()
          if (!event) break
          stroke.moves.push([event.x, event.y])
        }
        stroke.hasEnded = true
      },
    }
    ;(controller as unknown as { activeTool: BaseTool }).activeTool =
      recorder as unknown as BaseTool
  })

  afterEach(() => {
    controller.destroy()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each(['pen', 'mouse'])('keeps a palm out of a %s stroke', async (type) => {
    send('pointerdown', type, 1, 300, 300)
    send('pointermove', type, 1, 320, 300)
    send('pointerdown', 'touch', 2, 700, 700)
    await vi.advanceTimersByTimeAsync(200)
    send('pointermove', 'touch', 2, 720, 700)
    send('pointerup', 'touch', 2, 720, 700)
    await vi.advanceTimersByTimeAsync(0)
    expect(strokes[0]!.hasEnded).toBe(false)
    send('pointerup', type, 1, 330, 300)
    await vi.advanceTimersByTimeAsync(0)
    expect(strokes).toHaveLength(1)
    expect(strokes[0]!.moves).toEqual([
      [320, 300],
      [330, 300],
    ])
  })

  it('lets a pen take over from a palm that landed first', async () => {
    send('pointerdown', 'touch', 2, 700, 700)
    send('pointerdown', 'pen', 1, 300, 300)
    await vi.advanceTimersByTimeAsync(200)
    send('pointerup', 'touch', 2, 700, 700)
    send('pointerup', 'pen', 1, 310, 300)
    await vi.advanceTimersByTimeAsync(0)
    expect(strokes).toHaveLength(1)
    expect(strokes[0]!.moves).toEqual([[310, 300]])
  })

  it.each(['mouse', 'touch'])(
    'ends a cancelled %s stroke at its last move',
    async (type) => {
      send('pointerdown', type, 1, 300, 300)
      send('pointermove', type, 1, 330, 300)
      send('pointercancel', type, 1, 0, 0)
      await vi.advanceTimersByTimeAsync(0)
      expect(strokes[0]!.hasEnded).toBe(true)
      expect(strokes[0]!.moves).toEqual([[330, 300]])
    }
  )

  it('counts a double click on the same point', () => {
    click(100, 100)
    time += 200
    click(101, 100)
    expect(tapCounts()).toEqual([1, 2])
  })

  it('does not count a drag, a slow click or a neighbouring point', () => {
    send('pointerdown', 'mouse', 1, 100, 100)
    send('pointermove', 'mouse', 1, 106, 100)
    send('pointerup', 'mouse', 1, 101, 100)
    time += 100
    click(100, 100)
    time += 500
    click(100, 100)
    time += 100
    click(108, 100)
    expect(tapCounts()).toEqual([1, 1, 1, 1])
  })

  it('tells points apart in a glyph further along the line', () => {
    model.glyph = modelOf('B', 1000).glyph
    click(1103, 100)
    time += 100
    click(1106, 100)
    expect(tapCounts()).toEqual([1, 1])
  })

  it('does not count a cancelled touch', async () => {
    send('pointerdown', 'touch', 1, 100, 100)
    await vi.advanceTimersByTimeAsync(200)
    send('pointercancel', 'touch', 1, 100, 100)
    send('pointerdown', 'touch', 2, 100, 100)
    send('pointerup', 'touch', 2, 100, 100)
    expect(tapCounts()).toEqual([1, 1])
  })

  it('does not count a click that landed on another glyph', () => {
    click(100, 100)
    model.glyph = modelOf('B').glyph
    time += 100
    click(100, 100)
    expect(tapCounts()).toEqual([1, 1])
  })
})
