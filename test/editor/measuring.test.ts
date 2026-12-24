// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { loadGlyphs } = vi.hoisted(() => ({ loadGlyphs: vi.fn() }))
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: loadGlyphs,
}))

import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import {
  readFontThickness,
  updateFontThickness,
} from '@/features/editor/measure/fontThickness'
import { createMeasurementReader } from '@/features/editor/measure/readMeasurement'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { useStrokeWorkspace } from '@/features/editor/strokes/useStrokeWorkspace'
import { SceneController } from '@/features/editor/tools/SceneController'
import i18n from '@/i18n'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

vi.stubGlobal(
  'Path2D',
  class {
    moveTo() {}
    lineTo() {}
    closePath() {}
    addPath() {}
  }
)

const box = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number
): PathData => ({
  id,
  closed: true,
  nodes: [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ].map(([nodeX, nodeY], index) => ({
    id: `${id}${index}`,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
    x: nodeX!,
    y: nodeY!,
  })),
})

const layer = (
  id: string,
  paths: PathData[],
  components: string[] = []
): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: components.map((glyphId) => ({
    id: `c-${glyphId}`,
    glyphId,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
  })),
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

const glyph = (char: string, layers: GlyphLayerData[]): GlyphData => ({
  id: char,
  name: char,
  unicodes: [char.codePointAt(0)!.toString(16)],
  activeLayerId: layers[0]!.id,
  layerOrder: layers.map(({ id }) => id),
  layers: Object.fromEntries(layers.map((item) => [item.id, item])),
})

// Level and upright strokes of a master, as thick as given.
const strokes = (level: number, upright: number) => [
  box('level', 100, 300, 600, level),
  box('upright', 800, 0, upright, 700),
]
const OTHERS = [...'一二三四五六七八九十']

const store = () => useStore.getState()
const steps = () => useStore.temporal.getState().pastStates.length

let projects = 0
let controller: SceneController
let model: SceneModel
let read: ReturnType<typeof createMeasurementReader>

const canvas = Object.assign(new EventTarget(), {
  getBoundingClientRect: () => ({ left: 0, top: 0 }),
  hasPointerCapture: () => false,
  releasePointerCapture: () => undefined,
  setPointerCapture: () => undefined,
  style: {},
})

const show = () => {
  const { editLocation, fontData } = store()
  model.glyph = buildPositionedGlyphs({
    activeToolId: 'pointer',
    editLocation,
    editorActiveGlyphIndex: 0,
    editorGlyphIds: ['林'],
    fontData,
    selectedLayerId: null,
    layerGeometryCache: new Map(),
  })[0]!
}

const open = async (
  shown: GlyphLayerData[],
  others = [layer('Light', strokes(60, 80))],
  font: Partial<FontData> = {}
) => {
  const glyphs = Object.fromEntries(
    [
      ...OTHERS.map((char) => glyph(char, others)),
      glyph('part', [layer('Light', [box('a', 100, 330, 600, 70)])]),
      glyph('林', shown),
    ].map((item) => [item.id, item])
  )
  loadGlyphs.mockImplementation(async (_project, ids: string[]) =>
    ids.map((id) => glyphs[id]!)
  )
  projects += 1
  store().loadProjectState(`p${projects}`, 'P', {
    unitsPerEm: 1000,
    glyphs,
    ...font,
  } as FontData)
  model = { canEdit: true } as unknown as SceneModel
  controller = new SceneController({
    canvasController: {
      canvas,
      context: { isPointInPath: () => false },
      localPoint: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      canvasPoint: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      canvasWidth: 1000,
      canvasHeight: 1000,
      magnification: 1,
      requestUpdate: () => undefined,
    } as unknown as CanvasController,
    model,
    onCommitNodePositions: (id, updates) =>
      store().updateNodePositions(id, updates),
  })
  read = createMeasurementReader(controller)
  show()
  controller.setActiveTool('ruler')
}

const send = async (
  type: string,
  x: number,
  y: number,
  pointerType = 'mouse',
  keys = {}
) => {
  canvas.dispatchEvent(
    Object.assign(new Event(type, { cancelable: true }), {
      button: 0,
      clientX: x,
      clientY: y,
      isPrimary: true,
      pageX: x,
      pageY: y,
      pointerId: 1,
      pointerType,
      ...keys,
    })
  )
  await new Promise((resolve) => setTimeout(resolve))
}
const pointAt = async (x: number, y: number) => {
  await send('pointermove', x, y)
  return read()?.note?.text
}
const labels = () => read()?.lines.map(({ text }) => text)

beforeEach(async () => {
  await i18n.changeLanguage('zh-TW')
})
afterEach(() => controller.destroy())

describe('pointing with the ruler', () => {
  it('tells the thickness beside the usual one', async () => {
    await open([layer('Light', strokes(64, 200))])
    expect(await pointAt(300, 310)).toBe('橫 64')
    await vi.waitFor(() => expect(read()?.note?.text).toBe('橫 64 · 常見 60'))
    expect(read()?.note?.isOff).toBe(false)
    expect(await pointAt(850, 100)).toBe('直 200 · 常見 80，偏粗')
    expect(read()?.note?.isOff).toBe(true)
  })

  it('tells how wide the white is, and nothing off the canvas', async () => {
    await open([layer('Light', strokes(60, 80))])
    expect(await pointAt(750, 330)).toBe('↔ 100')
    expect(await pointAt(50, 330)).toBe('↔ 100')
    await send('pointerleave', 50, 330)
    expect(read()).toBeNull()
  })

  it('counts components, and only what this character has', async () => {
    await open([layer('Light', strokes(60, 80), ['part'])])
    expect(await pointAt(300, 390)).toBe('橫 100')
  })

  it('says what is usual in the shown master only', async () => {
    const both = [
      layer('Light', strokes(60, 80)),
      layer('Bold', strokes(120, 160)),
    ]
    const source = (id: string, weight: number) => ({
      id,
      name: id,
      location: { weight },
    })
    await open(both, both, {
      axes: {
        axes: [
          {
            name: 'weight',
            tag: 'wght',
            label: 'Weight',
            minValue: 0,
            defaultValue: 0,
            maxValue: 100,
          },
        ],
        mappings: [],
      },
      sources: { Light: source('Light', 0), Bold: source('Bold', 100) },
    } as unknown as Partial<FontData>)
    useStore.setState({ activeMasterId: 'Bold', editLocation: { weight: 100 } })
    show()
    await pointAt(300, 310)
    await updateFontThickness('Bold')
    await vi.waitFor(() => expect(read()?.note?.text).toBe('橫 120 · 常見 120'))
    await updateFontThickness(null)
    useStore.setState({ activeMasterId: null, editLocation: { weight: 50 } })
    show()
    expect(await pointAt(300, 310)).toBe('橫 90')
  })

  it('says nothing of a layer that is only at one place of an axis', async () => {
    const between = {
      ...layer('Light', strokes(64, 80)),
      braceLocation: { weight: 50 },
    }
    await open([between])
    await updateFontThickness(null)
    expect(await pointAt(300, 310)).toBe('橫 64')
  })

  it('measures again what was changed but not saved yet', async () => {
    await open([layer('Light', strokes(64, 80))])
    await updateFontThickness(null)
    expect(await pointAt(300, 310)).toBe('橫 64 · 常見 60')
    for (const char of OTHERS) {
      const { paths } = store().fontData!.glyphs[char]!.layers!.Light!
      const updates = paths[0]!.nodes.slice(2).map(({ id, x }) => ({
        pathId: 'level',
        nodeId: id,
        newPos: { x, y: 370 },
      }))
      store().updateNodePositions(char, updates)
    }
    await updateFontThickness(null)
    expect(await pointAt(300, 310)).toBe('橫 64 · 常見 70')
  })

  it('changes neither the font nor what can be undone', async () => {
    await open([layer('Light', strokes(60, 80))])
    const before = store().fontData
    const count = steps()
    await pointAt(300, 310)
    await updateFontThickness(null)
    await send('pointerdown', 300, 310)
    await send('pointermove', 300, 600)
    await send('pointerup', 300, 600)
    expect(store().fontData).toBe(before)
    expect(steps()).toBe(count)
  })
})

describe('the line that is drawn', () => {
  it('has every ink and white on it, until the next click', async () => {
    await open([layer('Light', strokes(60, 80))])
    await send('pointerdown', 50, 330)
    await send('pointermove', 300, 340, 'mouse', { shiftKey: true })
    expect(labels()).toEqual(['100', '600', '100', '80', '120'])
    await send('pointerup', 300, 340)
    await send('pointerleave', 300, 340)
    expect(labels()).toHaveLength(5)
    await send('pointerdown', 300, 330)
    await send('pointerup', 300, 330)
    await send('pointerleave', 300, 330)
    expect(read()).toBeNull()
  })
})

describe('a pen', () => {
  it('draws the line, and a tap tells what is under it', async () => {
    await open([layer('Light', strokes(60, 80))])
    await send('pointerdown', 50, 330, 'pen')
    await send('pointermove', 300, 330, 'pen')
    await send('pointerup', 300, 330, 'pen')
    await send('pointerleave', 300, 330, 'pen')
    expect(labels()).toEqual(['100', '600', '100', '80', '120'])
    // Without having hovered there.
    await send('pointerdown', 300, 330, 'pen')
    await send('pointerup', 300, 330, 'pen')
    expect(read()?.note?.text).toMatch(/^橫 60/)
    expect(labels()).toEqual([undefined])
  })
})

describe('in a vertical column', () => {
  it('measures up and down to the cell', async () => {
    await open([layer('Light', [box('level', 100, 300, 600, 60)])])
    model.glyph!.vertical = {
      top: 880,
      height: 1000,
      unitsPerEm: 1000,
      kerningWithPrevious: 0,
    }
    expect(await pointAt(300, 600)).toBe('↕ 520')
    await send('pointerdown', 300, 700)
    await send('pointermove', 300, 500)
    expect(labels()).toEqual(['520', '60', '420'])
    await send('pointerup', 300, 500)
  })
})

describe('a finger', () => {
  it('moves the measurement, which stays when it is lifted', async () => {
    await open([layer('Light', strokes(60, 80))])
    await send('pointerdown', 750, 330, 'touch')
    await send('pointermove', 780, 330, 'touch')
    await send('pointermove', 300, 330, 'touch')
    await send('pointerup', 300, 330, 'touch')
    expect(read()?.note).toMatchObject({ isAbove: true })
    expect(read()?.note?.text).toMatch(/^橫 60/)
    controller.setActiveTool('pointer')
    expect(read()).toBeNull()
  })
})

describe('dragging with the pointer', () => {
  const drag = async (
    selected: number[],
    from: [number, number],
    to: [number, number]
  ) => {
    controller.setActiveTool('pointer')
    controller.setSelection(new Set(selected.map((index) => `point/${index}`)))
    await send('pointerdown', ...from)
    await send('pointermove', ...to, 'mouse', { ctrlKey: true })
    const text = read()?.note?.text
    await send('pointerup', ...to)
    return text
  }

  it('shows the thickness that changes, only while dragging', async () => {
    await open([layer('Light', strokes(60, 80))])
    await updateFontThickness(null)
    expect(await drag([2, 3], [700, 360], [700, 372])).toBe('橫 72 · 常見 60')
    expect(read()).toBeNull()
  })

  it('works out what is usual only after the drag', async () => {
    await open([layer('Light', strokes(60, 80))])
    loadGlyphs.mockClear()
    controller.setActiveTool('pointer')
    controller.setSelection(new Set(['point/2', 'point/3']))
    await send('pointerdown', 700, 360)
    await send('pointermove', 700, 372, 'mouse', { ctrlKey: true })
    expect(read()?.note?.text).toBe('橫 72')
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(loadGlyphs).not.toHaveBeenCalled()
    await send('pointerup', 700, 372)
    expect(read()).toBeNull()
    await vi.waitFor(() => expect(readFontThickness(null)?.level).toBe(60))
  })

  it('waits with the other characters while something is dragged', async () => {
    await open([layer('Light', strokes(60, 80))])
    loadGlyphs.mockClear()
    let isBusy = true
    const update = updateFontThickness(null, () => isBusy)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(loadGlyphs).not.toHaveBeenCalled()
    isBusy = false
    expect(await update).toBe(true)
    expect(readFontThickness(null)?.level).toBe(60)
  })

  it('leaves a written stroke alone, which shows its own weight', async () => {
    await open([layer('Light', strokes(60, 80))])
    model.glyph!.strokes = [
      { contourIndex: 0 },
    ] as unknown as typeof model.glyph.strokes
    expect(await drag([2, 3], [700, 360], [700, 372])).toBeUndefined()
  })

  it('stays quiet when a stroke is only moved', async () => {
    await open([layer('Light', strokes(60, 80))])
    expect(await drag([0, 1, 2, 3], [700, 360], [720, 372])).toBeUndefined()
  })

  it('stays quiet when a stroke is moved onto another one', async () => {
    const twice = [...strokes(60, 80), box('other', 100, 400, 600, 60)]
    await open([layer('Light', twice)])
    expect(await drag([0, 1, 2, 3], [700, 360], [700, 410])).toBeUndefined()
  })

  it('does not show the number of the drag before', async () => {
    await open([layer('Light', strokes(60, 80))])
    let now = 0
    // Measuring is slow, so there is a pause after it.
    const clock = vi.spyOn(performance, 'now')
    clock.mockImplementation(() => (now += 5))
    expect(await drag([2, 3], [700, 360], [700, 372])).toMatch(/^橫 72/)
    expect(read()).toBeNull()
    show()
    expect(await drag([0, 1, 2, 3], [700, 372], [720, 380])).toBeUndefined()
    clock.mockRestore()
  })

  it('is over when the editor closes', async () => {
    await open([layer('Light', strokes(60, 80))])
    controller.setActiveTool('pointer')
    controller.setSelection(new Set(['point/2']))
    await send('pointerdown', 700, 360)
    expect(controller.isDragging).toBe(true)
    controller.destroy()
    expect(controller.isDragging).toBe(false)
  })

  it('leaves the place beside the pointer to the angle', async () => {
    await open([layer('Light', strokes(60, 80))])
    controller.setActiveTool('pointer')
    controller.setSelection(new Set(['point/2', 'point/3']))
    await send('pointerdown', 700, 360)
    await send('pointermove', 700, 372, 'mouse', { ctrlKey: true })
    expect(read()?.note?.text).toMatch(/^橫 72/)
    const at = { x: 700, y: 372 }
    model.turning = { pivot: at, pointer: at, label: '15°' }
    expect(read()).toBeNull()
    await send('pointerup', 700, 372)
  })
})

describe('holding M', () => {
  const start = async () => {
    controller.setActiveTool('pointer')
    controller.setSelection(new Set(['point/2', 'point/3']))
    await send('pointerdown', 700, 360)
  }
  const thicken = (y: number) =>
    send('pointermove', 700, y, 'mouse', { ctrlKey: true })
  const measure = () => {
    model.pointer = { x: 300, y: 330 }
    return read()?.note?.text
  }

  it('follows the outline while the drag goes on', async () => {
    await open([layer('Light', strokes(60, 80))])
    await start()
    await thicken(370)
    controller.setActiveTool('ruler')
    expect(measure()).toMatch(/^橫 70/)
    await thicken(380)
    expect(measure()).toMatch(/^橫 80/)
    await send('pointerup', 700, 380)
  })

  it('sees what another tool has changed since', async () => {
    await open([layer('Light', strokes(60, 80))])
    const { path } = model.glyph!.glyph
    expect(measure()).toMatch(/^橫 60/)
    controller.setActiveTool('pointer')
    read()
    path.setPoint!(2, { ...path.getPoint!(2), y: 390 })
    path.setPoint!(3, { ...path.getPoint!(3), y: 390 })
    controller.setActiveTool('ruler')
    expect(measure()).toMatch(/^橫 90/)
  })
})

describe('drawing with the stroke tool', () => {
  it('goes on after the ruler, but not after another tool', () => {
    const drawing = { glyphId: '林', layerId: 'Light', pathId: null }
    useStrokeState.setState({ drawing: { ...drawing, start: { x: 0, y: 0 } } })
    const ref = { current: null }
    const { rerender, unmount } = renderHook(
      ({ toolId }: { toolId: ToolId }) => useStrokeWorkspace('林', toolId, ref),
      { initialProps: { toolId: 'stroke' } }
    )
    for (const toolId of ['ruler', 'stroke'] as const) rerender({ toolId })
    expect(useStrokeState.getState().drawing).not.toBeNull()
    rerender({ toolId: 'pen' })
    expect(useStrokeState.getState().drawing).toBeNull()
    unmount()
  })
})
