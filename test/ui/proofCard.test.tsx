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
import { useLiveOutlineSource } from '@/features/editor/proof/liveOutline'
import { ProofCard } from '@/features/editor/proof/ProofCard'
import type { SceneController } from '@/features/editor/tools'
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
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  }
)

// The outlines that each canvas shows now.
const fills = new Map<HTMLCanvasElement, string[]>()
const colors = new Map<HTMLCanvasElement, string>()
let boxes = 0
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
  function (this: HTMLCanvasElement) {
    const context = {
      setTransform: () => {},
      clearRect: () => fills.set(this, []),
      fill: (path: FakePath) => {
        fills.get(this)!.push(path.d)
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

it('asks once for a neighbour that cannot be loaded', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  load([TEN[0]!, ...Array.from('天地玄').map((character) => glyph(character))])
  loadGeometry.mockRejectedValue(new Error('closed'))
  await renderOpen()
  await settle(2000)
  expect(block()).toEqual([outline(100)])
  expect(loadGeometry).toHaveBeenCalledTimes(1)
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

it('takes others when a neighbour is deleted', async () => {
  load(TEN)
  await renderOpen()
  act(() => store().deleteGlyphs(['天']))
  await settle()
  await settle()
  expect(block()).toHaveLength(9)
  expect(block()).not.toContain(outline(101))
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
