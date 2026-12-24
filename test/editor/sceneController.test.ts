import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import type { BaseTool, ToolEvent } from '@/features/editor/tools/BaseTool'
import { drawWithFingers } from '@/features/editor/tools/penInput'
import { SceneController } from '@/features/editor/tools/SceneController'

interface Stroke {
  start: ToolEvent
  moves: Array<[number, number]>
  pressures: Array<number | undefined>
  hasEnded: boolean
  isCancelled?: boolean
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
  let pans: Array<[number, number]>

  const send = (
    type: string,
    pointerType: string,
    pointerId: number,
    x: number,
    y: number,
    more: Partial<PointerEvent> = {}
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
        ...more,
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
    pans = []
    controller = new SceneController({
      canvasController: {
        canvas,
        isTouching: false,
        canvasPoint: (point: { x: number; y: number }) => point,
        localPoint: (point: { x: number; y: number }) => point,
        magnification: 1,
        panBy: (x: number, y: number) => pans.push([x, y]),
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
        stream: {
          next: () => Promise<ToolEvent | undefined>
          isCancelled?: boolean
        },
        start: ToolEvent
      ) => {
        const stroke: Stroke = {
          start,
          moves: [],
          pressures: [],
          hasEnded: false,
        }
        strokes.push(stroke)
        for (;;) {
          const event = await stream.next()
          if (!event) break
          stroke.moves.push([event.x, event.y])
          stroke.pressures.push(event.pressure)
        }
        stroke.hasEnded = true
        stroke.isCancelled = stream.isCancelled
      },
    }
    ;(controller as unknown as { activeTool: BaseTool }).activeTool =
      recorder as unknown as BaseTool
  })

  afterEach(() => {
    drawWithFingers()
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

  describe('with a drawing tool', () => {
    beforeEach(() => {
      controller.activeToolIdentifier = 'brush'
    })

    const dragFinger = async (id = 2) => {
      send('pointerdown', 'touch', id, 100, 100)
      await vi.advanceTimersByTimeAsync(200)
      send('pointermove', 'touch', id, 130, 100)
      send('pointermove', 'touch', id, 150, 120)
      send('pointerup', 'touch', id, 150, 120)
      await vi.advanceTimersByTimeAsync(0)
    }

    it('draws with a finger as long as there is no pen', async () => {
      await dragFinger()
      expect(strokes).toHaveLength(1)
      expect(pans).toEqual([])
    })

    it('moves the canvas with a finger once a pen came near', async () => {
      send('pointermove', 'pen', 1, 300, 300)
      await dragFinger()
      expect(strokes).toHaveLength(0)
      expect(pans.reduce(([x, y], [dx, dy]) => [x + dx, y + dy])).toEqual([
        50, 20,
      ])
      drawWithFingers()
      await dragFinger(3)
      expect(strokes).toHaveLength(1)
    })

    it('still selects with a finger beside a pen', async () => {
      controller.activeToolIdentifier = 'pointer'
      send('pointermove', 'pen', 1, 300, 300)
      await dragFinger()
      expect(strokes).toHaveLength(1)
    })

    it('drops what a palm drew before the pen came down', async () => {
      send('pointerdown', 'touch', 2, 700, 700)
      await vi.advanceTimersByTimeAsync(200)
      send('pointermove', 'touch', 2, 720, 700)
      send('pointerdown', 'pen', 1, 300, 300)
      await vi.advanceTimersByTimeAsync(0)
      send('pointermove', 'touch', 2, 740, 700)
      send('pointermove', 'pen', 1, 310, 300)
      send('pointerup', 'touch', 2, 740, 700)
      send('pointerup', 'pen', 1, 320, 300)
      await vi.advanceTimersByTimeAsync(0)
      expect(strokes.map(({ isCancelled }) => isCancelled)).toEqual([
        true,
        false,
      ])
      expect(strokes[1]!.moves).toEqual([
        [310, 300],
        [320, 300],
      ])
      expect(pans).toEqual([])
    })

    it('does not begin when the pen is up again before the palm is over', async () => {
      send('pointerdown', 'touch', 2, 700, 700)
      await vi.advanceTimersByTimeAsync(200)
      send('pointerdown', 'pen', 1, 300, 300)
      send('pointerup', 'pen', 1, 300, 300)
      await vi.advanceTimersByTimeAsync(0)
      expect(strokes).toHaveLength(1)
      expect(controller.isDragging).toBe(false)
    })

    it('drops a touch that the tablet takes back', async () => {
      send('pointerdown', 'touch', 2, 700, 700)
      await vi.advanceTimersByTimeAsync(200)
      send('pointercancel', 'touch', 2, 0, 0)
      await vi.advanceTimersByTimeAsync(0)
      expect(strokes[0]!.isCancelled).toBe(true)
    })

    it('keeps what a pen drew before the system took over', async () => {
      send('pointerdown', 'pen', 1, 300, 300)
      send('pointermove', 'pen', 1, 330, 300)
      send('pointercancel', 'pen', 1, 0, 0)
      await vi.advanceTimersByTimeAsync(0)
      expect(strokes[0]!.isCancelled).toBe(false)
    })

    it.each([
      ['eraser', 5, 32],
      ['side button', 2, 2],
    ])('does not draw with the %s', (_, button, buttons) => {
      send('pointerdown', 'pen', 1, 300, 300, { button, buttons })
      send('pointerup', 'pen', 1, 330, 300, { button })
      expect(strokes).toHaveLength(0)
      expect(controller.isDragging).toBe(false)
    })

    it('opens no menu in the middle of a stroke of the pen', () => {
      const opened = vi.fn()
      canvas.addEventListener('contextmenu', opened)
      const openMenu = () =>
        canvas.dispatchEvent(new Event('contextmenu', { cancelable: true }))
      send('pointerdown', 'pen', 1, 300, 300)
      openMenu()
      expect(opened).not.toHaveBeenCalled()
      send('pointerup', 'pen', 1, 330, 300)
      openMenu()
      expect(opened).toHaveBeenCalledTimes(1)
    })

    it('tells tools the pressure of a pen, but not where it is lifted', async () => {
      send('pointerdown', 'pen', 1, 300, 300, { pressure: 0.3 })
      send('pointermove', 'pen', 1, 310, 300, { pressure: 0.4 })
      send('pointerup', 'pen', 1, 320, 300, { pressure: 0 })
      await vi.advanceTimersByTimeAsync(0)
      expect(strokes[0]!.start.pressure).toBe(0.3)
      expect(strokes[0]!.start.time).toBe(1000)
      expect(strokes[0]!.pressures).toEqual([0.4, undefined])
    })

    it.each([
      [['stylus'], true],
      [['direct', 'stylus'], true],
      [['direct'], false],
      [[undefined], false],
    ])('keeps Scribble off touches of %s', (types, isKept) => {
      const event = Object.assign(
        new Event('touchmove', { cancelable: true }),
        { touches: types.map((touchType) => ({ touchType })) }
      )
      canvas.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(isKept)
    })
  })
})
