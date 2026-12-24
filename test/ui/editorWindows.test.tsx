// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/registerPaper', () => ({}))
vi.mock('@/lib/glyph/glyphwikiVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiVariantMap: async () => new Map(),
}))
vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/glyph/glyphwikiComposition')>()
  const map = new Map(
    [
      '沽\t氵:14,12,70,188:01\t古:66,10,186,190:01',
      '沐\t氵:14,12,70,188:01\t木:66,10,186,190:01',
      '枯\t木:14,12,70,188:01\t古:66,10,186,190:01',
    ].map((line) => {
      const { target, parts } = original.parseCompositionLine(line)!
      return [target, parts] as const
    })
  )
  return { ...original, getGlyphwikiCompositionMap: async () => map }
})

vi.mock('@/lib/components/componentSearchWorkerClient', () => ({
  searchProjectGlyphsByComponent: async ({
    character,
    selectedComponent,
  }: {
    character: string
    selectedComponent: string | null
  }) => {
    const parts = { 沽: ['氵', '古'], 沐: ['氵', '木'], 枯: ['木', '古'] }
    const components = parts[character as keyof typeof parts] ?? []
    const activeComponent = selectedComponent ?? components[0] ?? null
    return {
      components,
      activeComponent,
      glyphIds: Object.entries(parts)
        .filter(
          ([id, own]) => id !== character && own.includes(activeComponent!)
        )
        .map(([id]) => id),
    }
  },
}))

import type { GlyphData, PathData } from '@/domain'
import { EditorLayout } from '@/features/editor/EditorLayout'
import {
  announceOpening,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const nothing = () => {}
vi.stubGlobal(
  'Path2D',
  class {
    constructor() {
      return new Proxy(this, { get: () => nothing })
    }
  }
)
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === 'measureText'
          ? () => ({ width: 1 })
          : nothing,
  }) as never
)
let width = 1440
const matchMedia = (query: string) => {
  const [, rem] = /min-width: ([\d.]+)rem/.exec(query) ?? []
  return {
    media: query,
    matches: rem !== undefined && width >= Number(rem) * 16,
    addEventListener: nothing,
    removeEventListener: nothing,
  }
}
vi.stubGlobal('matchMedia', matchMedia)
window.matchMedia = matchMedia as never
vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
  () => new DOMRect(0, 0, width, 900)
)

const store = () => useStore.getState()
const rect = (id: string, x1: number, x2: number): PathData => ({
  id,
  closed: true,
  nodes: [
    [x1, -50],
    [x2, -50],
    [x2, 820],
    [x1, 820],
  ].map(([x, y], index) => ({
    id: `${id}${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})
const glyph = (character: string, ...paths: PathData[]): GlyphData => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
  activeLayerId: 'm',
  layerOrder: ['m'],
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      associatedMasterId: 'm',
      paths,
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
})
const open = async (character: string) => {
  await act(async () => {
    store().setEditorTextState(character, [character], 1, 0)
    announceOpening()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
}
const show = async (character: string) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphOrder: ['沽', '沐', '枯', 'A'],
    glyphs: {
      沽: glyph('沽'),
      沐: glyph('沐', rect('l', 70, 340), rect('r', 350, 930)),
      枯: glyph('枯', rect('l', 70, 340), rect('r', 350, 930)),
      A: glyph('A', rect('a', 100, 600)),
    },
  })
  store().setEditorTextState(character, [character], 1, 0)
  const view = renderWithProviders(
    <QueryClientProvider client={new QueryClient()}>
      <EditorLayout />
    </QueryClientProvider>
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
  return view
}
const parts = () =>
  document.querySelector<HTMLElement>('[data-window=parts]:not([hidden])')
const sheets = () => document.querySelectorAll('[data-window]:not([hidden])')
const details = () =>
  document.querySelector<HTMLElement>('[data-window=details]:not([hidden])')
// Much faster than by role in a tree of this size.
const button = (name: string | RegExp) => {
  const [found, ...others] = [
    ...document.querySelectorAll<HTMLElement>(
      ':not([aria-label="選取與這個字"]) > button'
    ),
  ].filter((item) => {
    const own = item.getAttribute('aria-label') ?? item.textContent
    return (
      !item.closest('[hidden]') &&
      (typeof name === 'string' ? own === name : name.test(own))
    )
  })
  if (!found || others.length > 0) throw new Error(`No single ${name}`)
  return found
}
const press = (name: string | RegExp) => fireEvent.click(button(name))
const pressFolded = (name: string) =>
  fireEvent.click(
    within(
      document.querySelector<HTMLElement>(
        '[role=group][aria-label="選取與這個字"]'
      )!
    ).getByText(name)
  )
const shownTab = () =>
  document.querySelector('[role=tab][aria-selected=true]')!.textContent
const pathsOf = (id: string) => store().fontData!.glyphs[id]!.layers!.m!.paths
const POINTS = ['l:l0', 'l:l1', 'l:l2']

beforeEach(() => {
  width = 1440
  localStorage.clear()
  useWindowStore.setState(
    {
      ...useWindowStore.getInitialState(),
      isFolded: { roomy: null, narrow: null },
    },
    true
  )
})
afterEach(() => {
  cleanup()
  store().closeProjectState()
})

it('offers the parts of an empty character, one after the other, and goes', async () => {
  await show('沽')
  expect(parts()).toBeInTheDocument()
  expect(button(/部件.*還缺 2 個/)).toBeInTheDocument()
  const view = store().viewport

  // The best source is chosen already.
  await waitFor(() => expect(button('放進來')).toBeEnabled())
  press('放進來')
  await waitFor(() => expect(button(/還缺 1 個/)).toBeInTheDocument())
  expect(parts()).toBeInTheDocument()
  await waitFor(() => expect(button('放進來')).toBeEnabled())
  press('放進來')
  await waitFor(() => expect(parts()).toBeNull())
  expect(pathsOf('沽')).toHaveLength(2)
  expect(store().viewport).toEqual(view)

  act(() => useStore.temporal.getState().undo())
  await waitFor(() => expect(parts()).toBeInTheDocument())
})

it('stays closed for the character it was closed for', async () => {
  await show('沽')
  press('收起放部件')
  expect(parts()).toBeNull()
  await open('沐')
  expect(parts()).toBeNull()
  await open('沽')
  expect(parts()).toBeNull()
  press(/還缺 2 個/)
  await open('沐')
  // Opened by hand.
  expect(parts()).toBeInTheDocument()
})

it('names what a character without parts has instead', async () => {
  await show('A')
  expect(parts()).toBeNull()
  expect(button('相關字形')).toBeInTheDocument()
})

it('follows the selection, but not against a tab chosen by hand', async () => {
  await show('沐')
  expect(shownTab()).toBe('這個字')
  act(() => store().setSelectedNodeIds(POINTS.slice(0, 1)))
  expect(shownTab()).toBe('選取')
  await act(
    async () =>
      void fireEvent.click(details()!.querySelectorAll('[role=tab]')[1]!)
  )
  act(() => store().setSelectedNodeIds(POINTS))
  expect(shownTab()).toBe('這個字')
  act(() => store().setSelectedNodeIds([]))
  act(() => store().setSelectedNodeIds(POINTS))
  expect(shownTab()).toBe('選取')

  // A press on the canvas clears the selection before it makes another.
  fireEvent.pointerDown(document.body)
  act(() => store().setSelectedNodeIds([]))
  expect(shownTab()).toBe('選取')
  await act(async () => void fireEvent.pointerUp(document.body))
  expect(shownTab()).toBe('這個字')
})

it('never moves the canvas for a window', async () => {
  await show('沐')
  const view = store().viewport
  expect(view.zoom).not.toBe(1)
  press('部件')
  expect(parts()).toBeInTheDocument()
  press('收起')
  expect(details()).toBeNull()
  press('試排')
  press('部件')
  pressFolded('選取')
  expect(details()).toBeInTheDocument()
  expect(store().viewport).toEqual(view)
  // It stays folded for the next visit.
  press('收起')
  expect(
    JSON.parse(localStorage.getItem('kumiko.app.detailsFolded.v1')!)
  ).toMatchObject({ roomy: true })
})

const centre = () => {
  const { zoom, pan } = store().viewport
  return width / 2 + pan.x + 500 * zoom
}

it('fits a character once, at the place where the last one was', async () => {
  await show('沐')
  const { zoom } = store().viewport
  expect(centre()).toBeCloseTo(width / 2)
  // Then the view is the user's, until the next character.
  act(() => store().setSelectedNodeIds(POINTS))
  press('放大')
  expect(store().viewport.zoom).toBeGreaterThan(zoom)
  await open('枯')
  expect(store().viewport.zoom).toBeCloseTo(zoom)
  expect(centre()).toBeCloseTo(width / 2)
  await open('沽')
  expect(parts()).toBeInTheDocument()
  expect(centre()).toBeCloseTo(width / 2)
})

it('follows the parts where there is no room for them otherwise', async () => {
  width = 1100
  await show('沐')
  pressFolded('這個字')
  await open('枯')
  const before = centre()
  await open('沽')
  expect(parts()).toBeInTheDocument()
  expect(centre()).toBeGreaterThan(before + 50)
  await open('沐')
  expect(parts()).toBeNull()
  expect(centre()).toBeCloseTo(before)
})

it('starts with the right window folded where both do not fit', async () => {
  width = 1100
  await show('沐')
  expect(details()).toBeNull()
  pressFolded('這個字')
  expect(details()).toBeInTheDocument()
})

it('opens the page that another screen asks for, once', async () => {
  store().requestEditorPage('kerning')
  await show('沐')
  expect(button('字距')).toHaveAttribute('aria-pressed', 'true')
  expect(store().editorPageRequest).toBeNull()
  press('回到這個字')
  expect(button(/特性與字距/)).toBeInTheDocument()
})

it('closes a window with Escape and goes back to its button', async () => {
  await show('沐')
  press('部件')
  const chip = parts()!.querySelector('button')!
  chip.focus()
  fireEvent.keyDown(chip, { key: 'Escape' })
  expect(parts()).toBeNull()
})

it('has one sheet at a time on a phone, below a canvas that stays', async () => {
  width = 390
  await show('沐')
  const canvas = document.querySelector('[data-editor-canvas]')
  const view = store().viewport
  press('調整')
  expect(details()).toBeInTheDocument()
  // A tap on the canvas does not change the sheet.
  act(() => store().setSelectedNodeIds(POINTS))
  act(() => store().setSelectedNodeIds([]))
  expect(details()).toBeInTheDocument()
  press('部件')
  expect(details()).toBeNull()
  expect(parts()).toBeInTheDocument()
  press('對照')
  expect(parts()).toBeNull()
  expect(button('疊字')).toBeInTheDocument()
  press('對照')
  expect(sheets()).toHaveLength(0)
  expect(button('更多工具')).toBeInTheDocument()
  expect(store().viewport).toEqual(view)
  expect(document.querySelector('[data-editor-canvas]')).toBe(canvas)
})

it('zooms and fits by key, and deletes from the selection bar', async () => {
  await show('沐')
  const { zoom } = store().viewport
  fireEvent.keyDown(window, { key: '+' })
  expect(store().viewport.zoom).toBeGreaterThan(zoom)
  fireEvent.keyDown(window, { key: '-' })
  fireEvent.keyDown(window, { key: '-' })
  expect(store().viewport.zoom).toBeLessThan(zoom)
  fireEvent.keyDown(window, { key: '0' })
  expect(store().viewport.zoom).toBeCloseTo(zoom)

  act(() => store().setSelectedNodeIds(['l:l0', 'l:l1', 'l:l2', 'l:l3']))
  press('刪除')
  expect(pathsOf('沐').map(({ id }) => id)).toEqual(['r'])
})

it('leads to a font or a picture where there is none to show', async () => {
  await show('沐')
  const picture = vi.spyOn(HTMLInputElement.prototype, 'click')
  press('底稿')
  expect(picture).toHaveBeenCalledOnce()
  press('參考字')
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
  expect(button('參考字')).toHaveAttribute('aria-pressed', 'false')
})
