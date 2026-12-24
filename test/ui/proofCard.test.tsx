// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const loadGeometry = vi.hoisted(() => vi.fn())
vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: loadGeometry,
}))

import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { packPaths } from '@/font/packPaths'
import { createProofScene } from '@/features/editor/proof/proofScene'
import { useLiveOutlineSource } from '@/features/editor/proof/liveOutline'
import { ProofCard } from '@/features/editor/proof/ProofCard'
import type { SceneController } from '@/features/editor/tools'
import { loadProofText } from '@/lib/preferences/proofText'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

class FakePath {
  d: string
  constructor(d = '') {
    this.d = d
  }
  addPath(path: FakePath) {
    this.d += path.d
  }
}
vi.stubGlobal('Path2D', FakePath)
vi.stubGlobal('DOMMatrix', class {})
const resizes = new Map<Element, () => void>()
vi.stubGlobal(
  'ResizeObserver',
  class {
    own: Element[] = []
    onResize: () => void
    constructor(onResize: () => void) {
      this.onResize = onResize
    }
    observe(element: Element) {
      this.own.push(element)
      resizes.set(element, this.onResize)
    }
    disconnect() {
      this.own.forEach((element) => resizes.delete(element))
    }
  }
)

const media = new Map<string, Set<() => void>>()
let isOsDark = false
const matchMedia = (query: string) => {
  const listeners = media.get(query) ?? new Set()
  media.set(query, listeners)
  return {
    get matches() {
      return isOsDark && query.includes('dark')
    },
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }
}
vi.stubGlobal('matchMedia', matchMedia)
window.matchMedia = matchMedia as never
const changeMedia = (part: string) =>
  act(() => {
    for (const [query, listeners] of media) {
      if (query.includes(part)) [...listeners].forEach((listener) => listener())
    }
  })

// The outlines that each canvas shows now.
const fills = new Map<HTMLCanvasElement, string[]>()
const colors = new Map<HTMLCanvasElement, string>()
// Where the baseline of each starts, in CSS pixels.
const places = new Map<HTMLCanvasElement, number[]>()
let boxes = 0
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
  function (this: HTMLCanvasElement) {
    let left = 0
    const context = {
      setTransform: (...matrix: number[]) => (left = matrix[4]!),
      clearRect: () => {
        fills.set(this, [])
        places.set(this, [])
      },
      fill: (path: FakePath) => {
        fills.get(this)!.push(path.d)
        places.get(this)!.push(left)
        colors.set(this, context.fillStyle)
      },
      strokeRect: () => (boxes += 1),
      fillText: () => {},
      getImageData: () => ({ data: [] }),
      fillStyle: '',
    }
    return context as never
  }
)
let width = 268
vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
  () => width
)

const square = (size: number) => [
  {
    id: 'path',
    closed: true,
    nodes: [
      [0, 0],
      [size, 0],
      [size, size],
    ].map(([x, y], index) => ({
      id: `n${index}`,
      x: x!,
      y: y!,
      kind: 'oncurve' as const,
      segmentType: 'line' as const,
    })),
  },
]
const outline = (size: number) => packPaths(square(size)).toSVGPath()
const layer = (id: string, size: number): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: square(size),
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})
const glyph = (
  character: string,
  layers?: Record<string, GlyphLayerData>
): GlyphData => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16)],
  hasDrawableContent: true,
  ...(layers && {
    layers,
    layerOrder: Object.keys(layers),
    activeLayerId: Object.keys(layers)[0],
  }),
})

const store = () => useStore.getState()
const load = (glyphs: GlyphData[], font: Partial<FontData> = {}) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: Object.fromEntries(glyphs.map((item) => [item.id, item])),
    ...font,
  })
  store().setSelectedGlyphId(glyphs[0]!.id)
  store().setEditorTextState(glyphs[0]!.id, [glyphs[0]!.id], 1, 0)
  useStore.temporal.getState().clear()
}
const settle = (ms = 400) =>
  act(() => vi.advanceTimersByTimeAsync(ms) as Promise<unknown>)
const shown = (selector: string) =>
  fills.get(document.querySelector<HTMLCanvasElement>(selector)!) ?? []
const block = () => shown('[data-proof-block]')
const user = () =>
  userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
const renderOpen = async () => {
  const view = renderWithProviders(<ProofCard />)
  const title = screen.getByRole('button', { name: /試排/ })
  if (title.getAttribute('aria-expanded') === 'false') fireEvent.click(title)
  await settle()
  // What an effect starts within act has its timers after it.
  await settle()
  return view
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal('requestIdleCallback', undefined)
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')))
  loadGeometry.mockReset().mockResolvedValue([])
  localStorage.removeItem('kumiko.project.proofText.v1.p')
  fills.clear()
  boxes = 0
  width = 268
  isOsDark = false
  window.devicePixelRatio = 1
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  store().closeProjectState()
})

const TEN = Array.from('語天地玄黃宇宙洪荒日').map((character, index) =>
  glyph(character, { m: layer('m', 100 + index) })
)

it('shows the glyph among eight others, and one line while closed', async () => {
  load(TEN)
  renderWithProviders(<ProofCard />)
  await settle()
  expect(document.querySelector('[data-proof-block]')).toBeNull()
  expect(shown('[data-proof-line=medium]')).toContain(outline(100))

  fireEvent.click(screen.getByRole('button', { name: /試排/ }))
  await settle()
  expect(block()).toHaveLength(9)
  expect(block()[4]).toBe(outline(100))
  expect(new Set(block()).size).toBe(9)
  for (const line of ['small', 'medium', 'large']) {
    expect(shown(`[data-proof-line=${line}]`)).toContain(outline(100))
  }
})

it('follows an edit and undo, and takes part in neither', async () => {
  load(TEN)
  await renderOpen()
  store().updateNodePosition('語', 'path', 'n1', { x: 700, y: 0 })
  await settle()
  expect(block()[4]).toContain('700')
  expect(useStore.temporal.getState().pastStates).toHaveLength(1)
  useStore.temporal.getState().undo()
  await settle()
  expect(block()[4]).toBe(outline(100))
})

it('follows a drag that the store does not know yet', async () => {
  load(TEN)
  const path = packPaths(square(100))
  const controller = {
    isDragging: false,
    sceneModel: { glyph: { glyphId: '語', glyph: { path, xAdvance: 1000 } } },
  }
  function Canvas() {
    useLiveOutlineSource({
      current: controller as unknown as SceneController,
    })
    return <canvas data-editor-canvas="true" />
  }
  renderWithProviders(
    <>
      <Canvas />
      <ProofCard />
    </>
  )
  await settle()
  const line = '[data-proof-line=medium], [data-proof-block]'
  const canvas = document.querySelector('[data-editor-canvas]')!
  fireEvent.pointerDown(canvas)
  controller.isDragging = true
  path.setPoint(1, { ...path.getPoint(1)!, x: 456 })
  await settle()
  expect(shown(line).join()).toContain('456')

  controller.isDragging = false
  fireEvent.pointerUp(canvas)
  await settle()
  expect(shown(line).join()).not.toContain('456')
})

it('does not draw again while a press changes nothing', async () => {
  load(TEN)
  const path = packPaths(square(100))
  const controller = {
    isDragging: true,
    sceneModel: { glyph: { glyphId: '語', glyph: { path, xAdvance: 1000 } } },
  }
  function Canvas() {
    useLiveOutlineSource({
      current: controller as unknown as SceneController,
    })
    return <canvas data-editor-canvas="true" />
  }
  renderWithProviders(
    <>
      <Canvas />
      <ProofCard />
    </>
  )
  await settle()
  fireEvent.pointerDown(document.querySelector('[data-editor-canvas]')!)
  await settle()
  const draws = vi.mocked(HTMLCanvasElement.prototype.getContext).mock.calls
  const count = draws.length
  await settle(2000)
  expect(draws).toHaveLength(count)
})

it('shows all glyphs in the master that is edited', async () => {
  const sources = {
    light: { id: 'light', name: 'Light', location: { Weight: 0 } },
    bold: { id: 'bold', name: 'Bold', location: { Weight: 100 } },
  }
  load(
    Array.from('語天地玄').map((character, index) =>
      glyph(character, {
        light: layer('light', 100 + index),
        bold: layer('bold', 300 + index),
      })
    ),
    {
      sources: sources as unknown as FontData['sources'],
      axes: {
        axes: [
          {
            name: 'Weight',
            label: 'Weight',
            tag: 'wght',
            minValue: 0,
            defaultValue: 0,
            maxValue: 100,
          },
        ],
      } as FontData['axes'],
    }
  )
  await renderOpen()
  expect(block().every((d) => /10\d/.test(d))).toBe(true)
  act(() => store().setActiveMasterId('bold'))
  await settle()
  expect(block()).toHaveLength(9)
  expect(block().every((d) => /30\d/.test(d))).toBe(true)
  act(() => store().setEditLocation({ Weight: 50 }))
  await settle()
  expect(block()).toHaveLength(9)
  expect(block().every((d) => /20\d/.test(d))).toBe(true)
})

it('loads neighbours without putting them into the store', async () => {
  const stored = Array.from('天地玄').map((character, index) =>
    glyph(character, { m: layer('m', 200 + index) })
  )
  load([TEN[0]!, ...Array.from('天地玄').map((character) => glyph(character))])
  loadGeometry.mockImplementation((_: string, ids: string[]) =>
    Promise.resolve(stored.filter(({ id }) => ids.includes(id)))
  )
  const { fontData } = store()
  await renderOpen()
  expect(block()).toHaveLength(9)
  expect(store().fontData).toBe(fontData)
  expect(loadGeometry).toHaveBeenCalledTimes(1)
})

const UNLOADED = () => Array.from('天地玄').map((character) => glyph(character))

it('tries again after the database could not be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  load([TEN[0]!, ...UNLOADED()])
  loadGeometry.mockRejectedValue(new Error('closed'))
  await renderOpen()
  expect(block()).toEqual([outline(100)])
  await settle(60_000)
  expect(loadGeometry.mock.calls.length).toBeGreaterThan(2)
  expect(loadGeometry.mock.calls.length).toBeLessThan(10)
  loadGeometry.mockResolvedValue(TEN)
  await settle(31_000)
  expect(block()).toHaveLength(9)
})

it('asks once for a neighbour that the database does not have', async () => {
  load([TEN[0]!, ...UNLOADED()])
  await renderOpen()
  act(() => store().updateNodePosition('語', 'path', 'n1', { x: 700, y: 0 }))
  await settle(2000)
  expect(loadGeometry).toHaveBeenCalledTimes(1)
})

const LIGHT = { id: 'light', name: 'Light', location: { Weight: 0 } }
const BOLD = { id: 'bold', name: 'Bold', location: { Weight: 100 } }
const HEAVY = { id: 'heavy', name: 'Heavy', location: { Weight: 200 } }
const WEIGHT = {
  axes: [
    {
      name: 'Weight',
      label: 'Weight',
      tag: 'wght',
      minValue: 0,
      defaultValue: 0,
      maxValue: 200,
    },
  ],
} as FontData['axes']

const loadTwoMasters = () => {
  const inMasters = (masters: Record<string, number>) => (character: string) =>
    glyph(
      character,
      Object.fromEntries(
        Object.entries(masters).map(([id, size]) => [id, layer(id, size)])
      )
    )
  load([inMasters({ light: 100, bold: 300 })('語'), ...UNLOADED()], {
    sources: { light: LIGHT, bold: BOLD },
    axes: WEIGHT,
  })
  return (masters: Record<string, number>) =>
    Array.from('天地玄').map(inMasters(masters))
}
const addHeavy = () => {
  store().applyImportedMaster({
    source: HEAVY,
    layersByGlyphId: { 語: layer('heavy', 500) },
  })
  store().setActiveMasterId('heavy')
}

it('reads neighbours again when a master was added', async () => {
  const stored = loadTwoMasters()
  loadGeometry.mockResolvedValue(stored({ light: 100, bold: 300 }))
  await renderOpen()
  expect(block()).toEqual(Array(9).fill(outline(100)))
  loadGeometry.mockResolvedValue(stored({ light: 100, bold: 300, heavy: 500 }))
  act(addHeavy)
  await settle()
  await settle()
  expect(block()).toEqual(Array(9).fill(outline(500)))
})

it('drops what was read before a master was added', async () => {
  const stored = loadTwoMasters()
  let finish: ((glyphs: GlyphData[]) => void) | undefined
  loadGeometry.mockReturnValueOnce(
    new Promise<GlyphData[]>((resolve) => (finish = resolve))
  )
  await renderOpen()
  loadGeometry.mockResolvedValue(stored({ light: 100, bold: 300, heavy: 500 }))
  act(addHeavy)
  finish!(stored({ light: 100, bold: 300 }))
  await settle()
  await settle()
  expect(block()).toEqual(Array(9).fill(outline(500)))
})

it('shows a component as it is now', async () => {
  const composite = glyph('林', {
    m: {
      ...layer('m', 0),
      paths: [],
      componentRefs: [
        {
          id: 'c',
          glyphId: '木',
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        },
      ],
    },
  })
  load([glyph('木', { m: layer('m', 100) }), composite, ...TEN.slice(1, 3)])
  await renderOpen()
  expect(block().filter((d) => d === outline(100)).length).toBeGreaterThan(1)
  store().updateNodePosition('木', 'path', 'n1', { x: 700, y: 0 })
  await settle()
  expect(block()).not.toContain(outline(100))
  expect(block().filter((d) => d.includes('700')).length).toBeGreaterThan(1)
})

it('shows a composite when its base is read after it', async () => {
  const composite = (character: string) =>
    glyph(character, {
      m: {
        ...layer('m', 0),
        paths: [],
        componentRefs: [
          {
            id: 'c',
            glyphId: '木',
            x: 0,
            y: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          },
        ],
      },
    })
  load([composite('林'), glyph('木'), ...Array.from('森楚焚').map(composite)])
  loadGeometry.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return [glyph('木', { m: layer('m', 100) })]
  })
  await renderOpen()
  expect(block()).not.toContain(outline(100))
  await settle(2000)
  expect(block()).toEqual(Array(9).fill(outline(100)))
})

it('changes one neighbour, or all', async () => {
  load([
    ...TEN,
    ...Array.from('月盈昃辰宿列張寒').map((c, index) =>
      glyph(c, { m: layer('m', 200 + index) })
    ),
  ])
  await renderOpen()
  const before = block()
  fireEvent.click(screen.getAllByRole('button', { name: /換掉/ })[0]!)
  await settle()
  expect(block()[0]).not.toBe(before[0])
  expect(block().slice(1)).toEqual(before.slice(1))
  fireEvent.click(screen.getByRole('button', { name: '換一批字' }))
  await settle()
  expect(block()[4]).toBe(before[4])
  expect(block()[1]).not.toBe(before[1])
})

it('keeps a sentence for the project and names what is missing', async () => {
  load(TEN)
  const view = await renderOpen()
  await user().type(screen.getByRole('textbox'), '天缺地{Enter}')
  await settle()
  expect(document.activeElement).toBe(document.body)
  expect(shown('[data-proof-line=large]')).toEqual([101, 100, 102].map(outline))
  expect(boxes).toBeGreaterThan(0)
  expect(screen.getByText('字型裡還沒有：缺')).toBeTruthy()
  view.unmount()
  await renderOpen()
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('天缺地')
})

it('does no work in a pane that is hidden', async () => {
  width = 0
  load([TEN[0]!, ...Array.from('天地玄').map((character) => glyph(character))])
  await renderOpen()
  expect(fills.size).toBe(0)
  expect(loadGeometry).not.toHaveBeenCalled()
})

it('turns light on dark', async () => {
  load(TEN)
  await renderOpen()
  const canvas =
    document.querySelector<HTMLCanvasElement>('[data-proof-block]')!
  const before = colors.get(canvas)
  fireEvent.click(screen.getByRole('button', { name: /改成/ }))
  await settle()
  expect([before, colors.get(canvas)].toSorted()).toEqual([
    '#080B0D',
    '#FFFFFF',
  ])
  fireEvent.click(screen.getByRole('button', { name: /改成/ }))
})

it('changes only the neighbour that was deleted or renamed', async () => {
  load([
    ...TEN,
    ...Array.from('月盈昃辰宿列張寒').map((c, index) =>
      glyph(c, { m: layer('m', 200 + index) })
    ),
  ])
  await renderOpen()
  fireEvent.click(screen.getAllByRole('button', { name: /換掉/ })[5]!)
  await settle()
  const names = () =>
    screen
      .getAllByRole('button', { name: /換掉/ })
      .map((button) => button.getAttribute('aria-label')!.at(3)!)
  for (const change of [
    (id: string) => store().deleteGlyphs([id]),
    (id: string) => store().renameGlyph(id, `${id}.old`),
  ]) {
    const before = names()
    const gone = before[2]!
    act(() => void change(gone))
    await settle()
    const after = names()
    expect(after[2]).not.toBe(gone)
    expect(after.toSpliced(2, 1)).toEqual(before.toSpliced(2, 1))
    expect(new Set(after).size).toBe(8)
  }
  // Nor does one that is gone come back.
  const gone = store().deletedGlyphIds
  for (let count = 0; count < 6; count += 1) {
    fireEvent.click(screen.getByRole('button', { name: '換一批字' }))
    expect(names().filter((name) => gone.includes(name))).toEqual([])
  }
})

it('kerns the lines', async () => {
  const kern = (value: number) => [
    {
      id: 'k',
      left: { kind: 'glyph' as const, glyph: '語' },
      right: { kind: 'glyph' as const, glyph: '天' },
      value,
    },
  ]
  load(TEN, { kerningPairs: kern(-250) as never })
  localStorage.setItem('kumiko.project.proofText.v1.p', '語天地')
  await renderOpen()
  const placesOf = () =>
    places.get(
      document.querySelector<HTMLCanvasElement>('[data-proof-line=large]')!
    )
  expect(placesOf()).toEqual([0, 30, 70])
  act(() =>
    useStore.setState((state) => {
      state.fontData!.kerningPairs = kern(250) as never
    })
  )
  await settle()
  expect(placesOf()).toEqual([0, 50, 90])
})

it('shows what an edit will do', async () => {
  load(TEN)
  await renderOpen()
  act(() =>
    useStore.setState({
      outlinePreview: { glyphId: '語', layerId: 'm', paths: square(640) },
    } as never)
  )
  await settle()
  expect(block()[4]).toBe(outline(640))
  act(() => useStore.setState({ outlinePreview: null }))
  await settle()
  expect(block()[4]).toBe(outline(100))
})

it('leaves out the drag of another glyph', async () => {
  load(TEN)
  const path = packPaths(square(456))
  const controller = {
    isDragging: true,
    sceneModel: { glyph: { glyphId: '天', glyph: { path, xAdvance: 1000 } } },
  }
  function Canvas() {
    useLiveOutlineSource({
      current: controller as unknown as SceneController,
    })
    return <canvas data-editor-canvas="true" />
  }
  renderWithProviders(
    <>
      <Canvas />
      <ProofCard />
    </>
  )
  await settle()
  fireEvent.pointerDown(document.querySelector('[data-editor-canvas]')!)
  act(() => store().updateNodePosition('語', 'path', 'n1', { x: 700, y: 0 }))
  await settle()
  expect(block()[4]).toContain('700')
  expect(block()).not.toContain(outline(456))
})

it('draws nothing after it is stopped', async () => {
  load(TEN)
  const canvas = document.createElement('canvas')
  const scene = createProofScene({ block: canvas, lines: {} }, () => {})
  scene.show({ glyphId: '語', neighbourIds: [], text: '', isDark: false })
  expect(fills.get(canvas)).toEqual([outline(100)])
  scene.stop()
  fills.clear()
  store().updateNodePosition('語', 'path', 'n1', { x: 700, y: 0 })
  changeMedia('dppx')
  await settle()
  expect(fills.size).toBe(0)
})

it('waits for the end of a composition', async () => {
  load(TEN)
  await renderOpen()
  const input = screen.getByRole<HTMLInputElement>('textbox')
  const type = (value: string, isComposing: boolean) => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!
    set.call(input, value)
    act(() => {
      input.dispatchEvent(
        new InputEvent('input', { bubbles: true, isComposing })
      )
    })
  }
  const saved = () => loadProofText('p')
  act(() => input.focus())
  type('天ㄩˋ', true)
  await settle()
  expect(input.value).toBe('天ㄩˋ')
  expect(saved()).toBe('')
  expect(screen.queryByText(/字型裡還沒有/)).toBeNull()
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(document.activeElement).toBe(input)
  type('天地', true)
  fireEvent.compositionEnd(input)
  await settle()
  expect(saved()).toBe('天地')
  expect(shown('[data-proof-line=large]')).toEqual([101, 102, 100].map(outline))
})

it('follows the colours of the system', async () => {
  load(TEN)
  await renderOpen()
  const canvas =
    document.querySelector<HTMLCanvasElement>('[data-proof-block]')!
  expect(colors.get(canvas)).toBe('#080B0D')
  isOsDark = true
  changeMedia('dark')
  await settle()
  expect(colors.get(canvas)).toBe('#FFFFFF')
  fireEvent.click(screen.getByRole('button', { name: '改成白底黑字' }))
  await settle()
  expect(colors.get(canvas)).toBe('#080B0D')
  fireEvent.click(screen.getByRole('button', { name: /改成/ }))
})

it('fits its bitmaps to the width and the screen', async () => {
  load(TEN)
  await renderOpen()
  const line = document.querySelector<HTMLCanvasElement>(
    '[data-proof-line=medium]'
  )!
  expect(line.width).toBe(268)
  width = 184
  act(() => resizes.get(line)!())
  expect(line.width).toBe(184)
  for (const ratio of [2, 1.5]) {
    window.devicePixelRatio = ratio
    changeMedia('dppx')
    await settle()
    expect(line.width).toBe(184 * ratio)
  }
})

it('leaves Escape in its sentence to itself', async () => {
  load(TEN)
  await renderOpen()
  const onEscape = vi.fn()
  window.addEventListener('keydown', onEscape)
  const input = screen.getByRole('textbox')
  act(() => input.focus())
  fireEvent.keyDown(input, { key: 'Escape' })
  window.removeEventListener('keydown', onEscape)
  expect(document.activeElement).toBe(document.body)
  expect(onEscape).not.toHaveBeenCalled()
})
