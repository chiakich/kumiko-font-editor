// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const clock = vi.hoisted(() => ({ cost: 0 }))
vi.mock('@/lib/components/partResize', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/components/partResize')>()
  return {
    ...original,
    resizePart: vi.fn((...args: Parameters<typeof original.resizePart>) => {
      const result = original.resizePart(...args)
      vi.advanceTimersByTime(clock.cost)
      return result
    }),
  }
})
vi.mock('@/features/editor/resize/showResizeNote', () => ({
  showResizeNote: vi.fn(),
}))

import { activeLayer, type PathData, type PathNode } from '@/domain'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { showResizeNote } from '@/features/editor/resize/showResizeNote'
import { SceneController } from '@/features/editor/tools/SceneController'
import type { ToolEvent } from '@/features/editor/tools/BaseTool'
import { PointerTool } from '@/features/editor/tools/PointerTool'
import { buildSelectionTransformBounds } from '@/features/editor/tools/PointerTool/transform'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import { resizePart } from '@/lib/components/partResize'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import { setKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

const bar = (
  id: string,
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
  isHole = false
): PathData => {
  const points = [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ]
  return {
    id,
    closed: true,
    nodes: (isHole ? points.reverse() : points).map(
      ([x, y], index): PathNode => ({
        id: `n${index}`,
        x: x!,
        y: y!,
        kind: 'oncurve',
        segmentType: 'line',
        smooth: index === 1,
      })
    ),
  }
}

// 口 with stems of 60 and bars of 30, next to a stroke of another part.
const PATHS = [
  bar('outer', 100, 0, 500, 700),
  bar('inner', 160, 30, 440, 670, true),
  bar('other', 600, 0, 660, 700),
]

const pathsNow = () =>
  activeLayer(useStore.getState().fontData!.glyphs['口']!).paths
const MOUTH = [0, 1, 2, 3, 4, 5, 6, 7]

const setUp = (selected: number[], magnification = 1) => {
  const positionGlyph = (layerId: string | null = null) =>
    buildPositionedGlyphs({
      activeToolId: 'pointer',
      editLocation: {},
      editorActiveGlyphIndex: 0,
      editorGlyphIds: ['口'],
      fontData: useStore.getState().fontData,
      selectedLayerId: layerId,
      layerGeometryCache: new Map(),
    })[0]
  const glyph = positionGlyph()
  const selection = new Set(selected.map((index) => `point/${index}`))
  const model = {
    glyph,
    canEdit: true,
    activeToolIdentifier: 'pointer',
    selection,
  } as unknown as SceneModel
  const canvasController = {
    canvas: new EventTarget(),
    canvasPoint: (point: { x: number; y: number }) => point,
    localPoint: (point: { x: number; y: number }) => point,
    magnification,
    requestUpdate: vi.fn(),
  } as unknown as CanvasController
  const controller = new SceneController({
    canvasController,
    model,
    onCommitNodePositions: (id, updates) =>
      useStore.getState().updateNodePositions(id, updates),
  })
  controller.selection = selection
  const path = glyph!.glyph.path
  model.selectionTransformBounds = buildSelectionTransformBounds(
    path,
    parsePointSelection(selection)
  )
  const tool = new PointerTool(canvasController, controller, model)
  const events: Array<ToolEvent | undefined> = []
  let wake = () => {}
  const eventAt = (x: number, y: number, keys: Partial<ToolEvent> = {}) =>
    ({
      ...keys,
      pageX: x,
      pageY: y,
      preventDefault: () => undefined,
    }) as unknown as ToolEvent
  const push = async (event?: ToolEvent) => {
    events.push(event)
    wake()
    await vi.advanceTimersByTimeAsync(0)
  }
  return {
    controller,
    canvasController,
    shown: () =>
      MOUTH.map((index) => model.glyph!.glyph.path.getPoint!(index)).map(
        ({ x, y }) => [x, y]
      ),
    // As the canvas does after an edit.
    rebuild: (layerId?: string) => {
      model.glyph = positionGlyph(layerId)
    },
    positioned: () => model.glyph,
    start: (x: number, y: number) => {
      const done = tool.handleDrag(
        {
          next: async () => {
            while (events.length === 0) {
              await new Promise<void>((resolve) => (wake = resolve))
            }
            return events.shift()
          },
          done: () => undefined,
        },
        eventAt(x, y)
      )
      return done
    },
    move: (x: number, y: number, keys?: Partial<ToolEvent>) =>
      push(eventAt(x, y, keys)),
    end: () => push(),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  clock.cost = 0
  vi.mocked(resizePart).mockClear()
  vi.mocked(showResizeNote).mockClear()
  setKeepsStrokeWeight(true)
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      口: {
        id: '口',
        name: '口',
        unicodes: ['53E3'],
        activeLayerId: 'm',
        layerOrder: ['m'],
        layers: {
          m: {
            id: 'm',
            name: 'm',
            type: 'master',
            paths: structuredClone(PATHS),
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 1000, lsb: 0, rsb: 0 },
          },
        },
      },
    },
  })
  useStore.temporal.getState().clear()
})

afterEach(() => {
  useStore.getState().closeProjectState()
  vi.useRealTimers()
})

const drag = async (
  selected: number[],
  to: [number, number],
  magnification?: number,
  keys?: Partial<ToolEvent>
) => {
  const session = setUp(selected, magnification)
  void session.start(500, 350)
  await session.move(490, 350)
  await session.move(...to, keys)
  await session.end()
  return session
}

describe('dragging the selection box with the stroke weight kept', () => {
  it('keeps the stems, the nodes and the other parts in one undo step', async () => {
    const session = await drag(MOUTH, [380, 350])
    const [outer, inner, other] = pathsNow()
    expect(getPathsBounds([outer!])).toEqual({
      xMin: 100,
      xMax: 380,
      yMin: 0,
      yMax: 700,
    })
    expect(measureStemWidths([outer!, inner!])).toEqual({ x: 60, y: 30 })
    expect(other).toEqual(PATHS[2])
    const structure = (paths: PathData[]) =>
      paths.map((path) => path.nodes.map((node) => ({ ...node, x: 0, y: 0 })))
    expect(structure(pathsNow())).toEqual(structure(PATHS))
    expect(session.controller.selection.size).toBe(8)

    expect(useStore.temporal.getState().pastStates).toHaveLength(1)
    useStore.temporal.getState().undo()
    expect(pathsNow()).toEqual(PATHS)
  })

  it('resizes only the master that is shown', async () => {
    useStore.setState((state) => {
      const glyph = state.fontData!.glyphs['口']!
      const paths = structuredClone(PATHS)
      paths[1]!.nodes.forEach((node) => {
        node.x += node.x < 300 ? 40 : -40
      })
      glyph.layers!.bold = { ...glyph.layers!.m!, id: 'bold', paths }
      glyph.layerOrder!.push('bold')
      glyph.activeLayerId = 'bold'
    })
    await drag(MOUTH, [420, 350])
    expect(measureStemWidths(pathsNow().slice(0, 2))!.x).toBe(100)
    const { m } = useStore.getState().fontData!.glyphs['口']!.layers!
    expect(m!.paths).toEqual(PATHS)
  })

  it('saves what was on the screen', async () => {
    const session = await drag(MOUTH, [380, 350])
    expect(session.shown()).toEqual(
      pathsNow()
        .slice(0, 2)
        .flatMap((path) => path.nodes.map(({ x, y }) => [x, y]))
    )
  })

  it.each([
    ['the setting is off', false, MOUTH],
    ['a contour is only partly selected', true, [0, 1, 2, 3, 4, 5]],
  ])('scales plainly while %s', async (_, isOn, selected) => {
    setKeepsStrokeWeight(isOn)
    await drag(selected, [300, 350])
    expect(resizePart).not.toHaveBeenCalled()
    expect(pathsNow()[0]!.nodes.map(({ x }) => x)).toEqual([100, 300, 300, 100])
    // 60 at half the width.
    expect(pathsNow()[1]!.nodes.map(({ x }) => x)).toContain(
      selected.length === 8 ? 130 : 160
    )
  })

  it('scales open paths plainly', async () => {
    useStore.setState((state) => {
      activeLayer(state.fontData!.glyphs['口']!).paths[1]!.closed = false
    })
    await drag(MOUTH, [300, 350])
    expect(resizePart).not.toHaveBeenCalled()
  })

  it('ends at the pointer at a high zoom', async () => {
    await drag(MOUTH, [383, 350], 12)
    const [outer, inner] = pathsNow()
    expect(getPathsBounds([outer!])!.xMax).toBe(383)
    expect(measureStemWidths([outer!, inner!])).toEqual({ x: 60, y: 30 })
  })

  it('keeps the proportions of the box and the stems while Shift is held', async () => {
    const before = getPathsBounds([PATHS[0]!])!
    await drag(MOUTH, [380, 350], 1, { shiftKey: true })
    const [outer, inner] = pathsNow()
    const after = getPathsBounds([outer!])!
    expect(after.xMax - after.xMin).toBe(280)
    expect(after.yMax - after.yMin).toBeCloseTo(
      (before.yMax - before.yMin) * 0.7,
      -0.5
    )
    expect(measureStemWidths([outer!, inner!])).toEqual({ x: 60, y: 30 })
  })

  it('tells about strokes that did not fit, once', async () => {
    await drag(MOUTH, [130, 350])
    expect(vi.mocked(showResizeNote).mock.calls).toEqual([['noRoom']])
  })

  it('leaves nothing to undo when nothing moved', async () => {
    const session = setUp(MOUTH)
    void session.start(500, 350)
    await session.end()
    expect(useStore.temporal.getState().pastStates).toHaveLength(0)
    expect(showResizeNote).not.toHaveBeenCalled()
  })

  it('fits a slow part only when the pointer rests or lets go', async () => {
    clock.cost = 80
    const session = setUp(MOUTH)
    void session.start(500, 350)
    for (let x = 490; x >= 380; x -= 10) {
      await session.move(x, 350)
    }
    expect(resizePart).toHaveBeenCalledTimes(1)
    // In between, the last fit follows the box.
    expect(session.shown()[1]![0]).toBeCloseTo(380)
    expect(session.shown()[4]![0]).toBeCloseTo(160 - 60 * (1 - 280 / 390), 0)

    vi.mocked(session.canvasController.requestUpdate).mockClear()
    await vi.advanceTimersByTimeAsync(500)
    expect(resizePart).toHaveBeenCalledTimes(2)
    expect(session.canvasController.requestUpdate).toHaveBeenCalled()
    expect(session.shown().map(([x]) => x)).toContain(320)

    await session.end()
    expect(resizePart).toHaveBeenCalledTimes(2)
    expect(measureStemWidths(pathsNow().slice(0, 2))!.x).toBe(60)
    await vi.advanceTimersByTimeAsync(500)
    expect(resizePart).toHaveBeenCalledTimes(2)
  })

  it('fits a slow part while a held key repeats', async () => {
    clock.cost = 80
    const session = setUp(MOUTH)
    void session.start(500, 350)
    await session.move(490, 350)
    await session.move(380, 350)
    const press = () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { shiftKey: true }))
    press()
    const shown = session.shown()
    for (let time = 0; time < 1000; time += 30) {
      press()
      await vi.advanceTimersByTimeAsync(30)
    }
    expect(resizePart).toHaveBeenCalledTimes(2)
    expect(session.shown()).not.toEqual(shown)
    await session.end()
    expect(measureStemWidths(pathsNow().slice(0, 2))).toEqual({ x: 60, y: 30 })
  })

  it('waits longer the slower a part is', async () => {
    clock.cost = 200
    const session = setUp(MOUTH)
    void session.start(500, 350)
    await session.move(490, 350)
    await session.move(380, 350)
    await vi.advanceTimersByTimeAsync(800)
    expect(resizePart).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(800)
    expect(resizePart).toHaveBeenCalledTimes(2)
  })

  it('does not stop a drag to fit a whole character', async () => {
    useStore.setState((state) => {
      const [stroke] = activeLayer(state.fontData!.glyphs['口']!).paths
      const { nodes } = stroke!
      stroke!.nodes = nodes.flatMap((node, side) =>
        Array.from({ length: 80 }, (_, index) => {
          const next = nodes[(side + 1) % 4]!
          const share = index / 80
          return {
            ...node,
            id: `${side}-${index}`,
            x: node.x + (next.x - node.x) * share,
            y: node.y + (next.y - node.y) * share,
          }
        })
      )
    })
    const session = setUp(Array.from({ length: 324 }, (_, index) => index))
    void session.start(500, 350)
    await session.move(490, 350)
    await session.move(300, 350)
    expect(resizePart).not.toHaveBeenCalled()
    expect(session.shown()[0]![0]).toBe(100)
    await session.end()
    expect(resizePart).toHaveBeenCalledTimes(1)
    expect(measureStemWidths(pathsNow().slice(0, 2))).toEqual({ x: 60, y: 30 })
  })

  it.each([true, false])(
    'leaves other contours alone when one is deleted during the drag (%s)',
    async (keepsStrokes) => {
      setKeepsStrokeWeight(keepsStrokes)
      const session = setUp(MOUTH)
      void session.start(500, 350)
      await session.move(490, 350)
      useStore.getState().replacePaths('口', ['outer'], [])
      session.rebuild()
      const kept = structuredClone(pathsNow())
      const steps = useStore.temporal.getState().pastStates.length
      await session.move(380, 350)
      await session.end()
      expect(pathsNow()).toEqual(kept)
      expect(useStore.temporal.getState().pastStates).toHaveLength(steps)
    }
  )

  it('changes nothing in a master that is opened during the drag', async () => {
    const other = structuredClone(
      useStore.getState().fontData!.glyphs['口']!.layers!.m!
    )
    useStore.setState((state) => {
      state.fontData!.glyphs['口']!.layers!.b = { ...other, id: 'b' }
    })
    const before = structuredClone(
      useStore.getState().fontData!.glyphs['口']!.layers
    )
    const session = setUp(MOUTH)
    void session.start(500, 350)
    await session.move(380, 350)
    const first = session.positioned()!
    expect(first.glyph.path.getPoint!(1).x).toBe(380)
    session.rebuild('b')
    await session.move(300, 350)
    await session.end()
    expect(useStore.getState().fontData!.glyphs['口']!.layers).toEqual(before)
    expect(first.glyph.path.getPoint!(1).x).toBe(500)
  })

  it('keeps the resize when an edit comes in between', async () => {
    const session = setUp(MOUTH)
    void session.start(500, 350)
    await session.move(490, 350)
    useStore
      .getState()
      .updateNodePositions('口', [
        { pathId: 'outer', nodeId: 'n0', newPos: { x: 101, y: 0 } },
      ])
    session.rebuild()
    await session.move(380, 350)
    expect(session.shown()[1]).toEqual([380, 0])
    await session.end()
    expect(getPathsBounds([pathsNow()[0]!])!.xMax).toBe(380)
    expect(measureStemWidths(pathsNow().slice(0, 2))).toEqual({ x: 60, y: 30 })
  })
})
