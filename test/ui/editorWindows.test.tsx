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
  getGlyphwikiVariantMap: async () => new Map([['⺼', '月']]),
}))
vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/glyph/glyphwikiComposition')>()
  const map = new Map(
    [
      '沽\t氵:14,12,70,188:01\t古:66,10,186,190:01',
      '沐\t氵:14,12,70,188:01\t木:66,10,186,190:01',
      '枯\t木:14,12,70,188:01\t古:66,10,186,190:01',
      '湘\t氵:14,12,70,188:01\t相:66,10,186,190:01',
      '相\t木:14,12,98,188:01\t目:104,10,186,190:01',
      '泪\t氵:14,12,70,188:01\t月:66,10,186,190:01',
      ...Array.from(
        { length: 100 },
        (_, index) =>
          `${String.fromCodePoint(0x5000 + index)}\t氵:14,12,70,188:01\t古:66,10,186,190:01`
      ),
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
    const parts = {
      沽: ['氵', '古'],
      沐: ['氵', '木'],
      枯: ['木', '古'],
      湘: ['氵', '相', '木', '目'],
      泪: ['氵', '⺼', '月'],
    }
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

import type { FontData, GlyphData, PathData } from '@/domain'
import { EditorLayout } from '@/features/editor/EditorLayout'
import { NOTE_OFFSET } from '@/features/editor/masters/noteOffset'
import {
  announceOpening,
  followPartsNeed,
  leaveEditor,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { getStroke } from '@/lib/strokes/stroke'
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
// Enough finished ones to tell where this font has the parts.
const finished = Object.fromEntries(
  Array.from({ length: 100 }, (_, index) => {
    const character = String.fromCodePoint(0x5000 + index)
    return [
      character,
      glyph(character, rect('l', 70, 340), rect('r', 350, 930)),
    ]
  })
)
const open = async (character: string) => {
  await act(async () => {
    store().setEditorTextState(character, [character], 1, 0)
    announceOpening()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
}
const show = async (character: string, font: Partial<FontData> = {}) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphOrder: ['沽', '沐', '枯', 'A'],
    glyphs: {
      沽: glyph('沽'),
      沐: glyph('沐', rect('l', 70, 340), rect('r', 350, 930)),
      枯: glyph('枯', rect('l', 70, 340), rect('r', 350, 930)),
      A: glyph('A', rect('a', 100, 600)),
      ...font.glyphs,
    },
    ...(font.sources ? { sources: font.sources } : {}),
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
const layerOf = (id: string) => store().fontData!.glyphs[id]!.layers!.m!
const pathsOf = (id: string) => layerOf(id).paths
const POINTS = ['l:l0', 'l:l1', 'l:l2']
const wait = (ms: number) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)))
// happy-dom has no layout, and only what is seen can take the focus.
Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
  configurable: true,
  get(this: HTMLElement) {
    return this.closest('[hidden]') ? null : this.parentElement
  },
})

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

it('goes on with a smaller part where nothing has the whole one', async () => {
  await show('湘', { glyphs: { 湘: glyph('湘') } })
  const chip = (part: string) => button(new RegExp(`^${part}`))
  await waitFor(() => expect(button('放進來')).toBeEnabled())
  press('放進來')
  await waitFor(() =>
    expect(chip('木')).toHaveAttribute('aria-pressed', 'true')
  )
  await waitFor(() => expect(button('放進來')).toBeEnabled())
  expect(parts()).not.toHaveTextContent('放好')

  // Chosen by hand it stays, and tells what there is instead.
  press(/^相/)
  await waitFor(() => expect(parts()).toHaveTextContent('可以改放「木」，'))
  press(/^木/)
  await waitFor(() => expect(button('放進來')).toBeEnabled())
  press('放進來')
  await waitFor(() =>
    expect(chip('目')).toHaveAttribute('aria-pressed', 'true')
  )
  await waitFor(() => expect(parts()).toHaveTextContent('要自己畫'))
  expect(parts()).not.toHaveTextContent('改放')
})

it('says once that a part with two names is missing', async () => {
  await show('泪', { glyphs: { 泪: glyph('泪') } })
  const missing = () =>
    [...parts()!.querySelectorAll('button')]
      .map((item) => item.textContent)
      .filter((text) => text.includes('還缺'))
  await waitFor(() => expect(missing()).toEqual(['氵還缺', '月還缺']))
  press('⺼')
  expect(missing()).toEqual(['氵還缺', '⺼還缺'])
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
  await wait(320)
  act(() => store().setSelectedNodeIds(POINTS))
  expect(shownTab()).toBe('選取')

  // A press on the canvas clears the selection before it makes another.
  fireEvent.pointerDown(document.body)
  act(() => store().setSelectedNodeIds([]))
  await wait(320)
  expect(shownTab()).toBe('選取')
  await act(async () => void fireEvent.pointerUp(document.body))
  // As between the two clicks on another contour.
  await wait(150)
  expect(shownTab()).toBe('選取')
  act(() => store().setSelectedNodeIds(POINTS))
  await wait(320)
  expect(shownTab()).toBe('選取')
  act(() => store().setSelectedNodeIds([]))
  await wait(320)
  expect(shownTab()).toBe('這個字')
})

it('leaves alone what was just deselected', async () => {
  await show('沐')
  act(() => store().setSelectedNodeIds(POINTS))
  await wait(50)
  press('整圈加粗、變細')
  await wait(20)
  const before = pathsOf('沐')
  const shown = () => details()!.textContent
  const text = shown()
  act(() => store().setSelectedNodeIds([]))
  // Nothing jumps away below the pointer either.
  expect(shown()).toBe(text)
  press('加粗')
  await wait(50)
  expect(pathsOf('沐')).toBe(before)
})

it('shows in a tab what was selected while the other one was open', async () => {
  await show('沐')
  act(() => store().setSelectedNodeIds(POINTS.slice(0, 1)))
  await wait(50)
  expect(button('折線')).toBeInTheDocument()
  // Both ends of a line are selected with a click on it.
  act(() => store().setSelectedNodeIds(POINTS.slice(0, 2)))
  press('改成曲線')
  expect(pathsOf('沐')[0]!.nodes).toHaveLength(6)
})

it('forgets the selected nodes that an undo takes away', async () => {
  await show('沐')
  act(() => {
    store().replacePaths('沐', [], [rect('new', 400, 500)])
    store().setSelectedNodeIds(['new:new0', 'new:new1', 'l:l0'])
  })
  fireEvent.keyDown(window, { key: 'z', metaKey: true })
  expect(pathsOf('沐')).toHaveLength(2)
  expect(store().selectedNodeIds).toEqual(['l:l0'])
})

it('deletes one point of a centre line with the button, as with the key', async () => {
  await show('A')
  const [start, bend, end] = [
    { kind: 'oncurve' as const, x: 100, y: 300 },
    { kind: 'oncurve' as const, x: 500, y: 300 },
    { kind: 'oncurve' as const, x: 500, y: 0 },
  ]
  act(() => {
    const pathId = store().addStroke('A', {
      line: [start, bend, end],
      weight: { x: 80, y: 60 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    })!
    useStrokeState.setState({ activePoint: { pathId, index: 1, count: 3 } })
  })
  press('刪除')
  expect(getStroke(pathsOf('A')[1]!)!.line).toEqual([start, end])
  press('刪除')
  expect(pathsOf('A')).toHaveLength(1)
})

const CORNER = [
  { kind: 'oncurve' as const, x: 100, y: 300 },
  { kind: 'oncurve' as const, x: 500, y: 300 },
  { kind: 'oncurve' as const, x: 500, y: 0 },
]
const addCorner = async () => {
  let pathId = ''
  act(() => {
    pathId = store().addStroke('A', {
      line: CORNER,
      weight: { x: 80, y: 60 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    })!
  })
  await wait(400)
  return {
    touch: (index: number, count: number) =>
      act(() =>
        useStrokeState.setState({ activePoint: { pathId, index, count } })
      ),
    lineNow: () => getStroke(pathsOf('A')[1]!)!.line,
  }
}
const inDetails = (name: string) =>
  within(details()!).queryByRole('button', { name })

it('changes a corner of a centre line in the window', async () => {
  await show('A')
  const { touch, lineNow } = await addCorner()
  expect(inDetails('平滑')).toBeNull()
  touch(1, 3)
  expect(inDetails('折線')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(inDetails('平滑')!)
  expect(lineNow()).toHaveLength(7)
  expect(lineNow()[3]).toMatchObject({ x: 500, y: 300, smooth: true })
  // The buttons stay with the point, also when it is undone.
  expect(inDetails('平滑')).toHaveAttribute('aria-pressed', 'true')
  act(() => useStore.temporal.getState().undo())
  expect(lineNow()).toEqual(CORNER)
  expect(inDetails('折線')).toHaveAttribute('aria-pressed', 'true')
  act(() => useStore.temporal.getState().redo())
  expect(inDetails('平滑')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(inDetails('折線')!)
  expect(lineNow()[3]).toMatchObject({ smooth: false })
  touch(0, 7)
  expect(inDetails('平滑')).toBeDisabled()
})

it('adds a point to a centre line with a button', async () => {
  await show('A')
  const { touch, lineNow } = await addCorner()
  const places = () => lineNow().map(({ x, y }) => [x, y])
  fireEvent.click(inDetails('加一個點')!)
  expect(places()).toEqual([
    [100, 300],
    [300, 300],
    [500, 300],
    [500, 0],
  ])
  // The new one is active, but the next goes where there is most room.
  expect(useStrokeState.getState().activePoint).toMatchObject({ index: 1 })
  fireEvent.click(inDetails('加一個點')!)
  expect(places().slice(2)).toEqual([
    [500, 300],
    [500, 150],
    [500, 0],
  ])
  act(() => useStore.temporal.getState().undo())
  expect(useStrokeState.getState().activePoint).toBeNull()
  // Nothing comes after the last one.
  touch(3, 4)
  fireEvent.click(inDetails('加一個點')!)
  expect(places().slice(-2)).toEqual([
    [500, 150],
    [500, 0],
  ])
  // After one that was clicked.
  touch(0, 5)
  fireEvent.click(inDetails('加一個點')!)
  expect(places()[1]).toEqual([200, 300])
})

it('keeps the focus on the button that adds points', async () => {
  await show('A')
  const { lineNow } = await addCorner()
  const addPoint = () => inDetails('加一個點')!
  addPoint().focus()
  fireEvent.click(addPoint())
  expect(addPoint()).toHaveFocus()
  const short = lineNow().map(({ x, y, ...node }) => ({
    ...node,
    x: 100 + x / 40,
    y: 300 + y / 40,
  }))
  const { id, stroke } = pathsOf('A')[1]!
  act(() =>
    store().updateStrokes('A', [
      { pathId: id, stroke: { ...stroke!, line: short } },
    ])
  )
  await wait(400)
  expect(addPoint()).toHaveFocus()
  expect(addPoint()).toHaveAttribute('aria-disabled', 'true')
  const steps = useStore.temporal.getState().pastStates.length
  fireEvent.click(addPoint())
  expect(useStore.temporal.getState().pastStates).toHaveLength(steps)
  expect(addPoint()).toHaveFocus()
})

it('keeps the focus on that button when it moves up in a sheet', async () => {
  width = 375
  await show('A')
  await addCorner()
  press(/^調整/)
  const addPoint = () => inDetails('加一個點')!
  addPoint().focus()
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
  fireEvent.click(addPoint())
  expect(scroll.mock.contexts).toEqual([
    addPoint().parentElement!.parentElement,
  ])
  scroll.mockRestore()
  expect(
    addPoint().compareDocumentPosition(
      within(details()!).getByText('位置與大小')
    ) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(addPoint()).toHaveFocus()
})

it('has the buttons of a point on top on a phone', async () => {
  width = 375
  await show('A')
  const { touch } = await addCorner()
  press(/^調整/)
  const isAbove = () =>
    Boolean(
      inDetails('加一個點')!.compareDocumentPosition(
        within(details()!).getByText('位置與大小')
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    )
  expect(isAbove()).toBe(false)
  touch(1, 3)
  expect(isAbove()).toBe(true)
})

it('keeps the note on other masters off the sheet of a phone', async () => {
  const offset = () =>
    document.documentElement.style.getPropertyValue(NOTE_OFFSET)
  width = 375
  await show('A')
  const sheet = () => document.querySelector('[data-window=details]')!
  press(/^調整/)
  for (const element of document.querySelectorAll('*')) {
    element.getBoundingClientRect = () =>
      new DOMRect(0, 400, 375, element === sheet() ? 300 : 0)
  }
  // Stands for the observer, which happy-dom never calls.
  fireEvent(window, new Event('resize'))
  expect(offset()).toBe(`${window.innerHeight - 400 + 8}px`)
})

it('opens the row of a guide that is selected on the canvas', async () => {
  await show('沐')
  act(() => store().setSelectedNodeIds(POINTS))
  act(() => {
    store().addGuideline('沐', 'glyph', { x: 0, y: 200, angle: 0 })
    store().setSelectedNodeIds(POINTS)
  })
  const guide = layerOf('沐').guidelines[0]!
  act(() =>
    store().selectGuideline({ glyphId: '沐', id: guide.id!, scope: 'glyph' })
  )
  expect(shownTab()).toBe('這個字')
  expect(button(/^參考線/)).toHaveAttribute('aria-expanded', 'true')
})

it('tells the layers apart for a screen reader', async () => {
  await show('沐')
  const eye = button('顯示圖層「m」')
  expect(eye).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(eye)
  expect(eye).toHaveAttribute('aria-pressed', 'false')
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

it('fits again when the parts come up late, unless the view was moved', async () => {
  width = 1100
  await show('沐')
  pressFolded('這個字')
  await open('沐')
  const before = centre()
  const comeUp = () =>
    act(() => {
      leaveEditor()
      followPartsNeed('late', 'loading')
      followPartsNeed('late', 'missing')
    })
  comeUp()
  expect(centre()).toBeGreaterThan(before + 50)

  act(leaveEditor)
  await open('沐')
  expect(centre()).toBeCloseTo(before)
  press('放大')
  const view = store().viewport
  comeUp()
  expect(store().viewport).toEqual(view)
})

it('undoes a change of another character only after opening that', async () => {
  await show('沐')
  act(() => store().setWorkspaceView('editor'))
  const { id } = pathsOf('沐')[0]!
  act(() => store().reversePaths('沐', [id]))
  const [first] = pathsOf('沐')[0]!.nodes
  await open('枯')
  press('放大')
  press('復原')
  await wait(40)
  expect(pathsOf('沐')[0]!.nodes[0]).toBe(first)
  expect(store().editorGlyphIds).toEqual(['沐'])
  expect(centre()).toBeCloseTo(width / 2)
  // Right after it, nobody has read what it says.
  press('復原')
  expect(pathsOf('沐')[0]!.nodes[0]).toBe(first)
  await wait(700)
  press('復原')
  expect(pathsOf('沐')[0]!.nodes[0]).not.toEqual(first)

  // In a line that shows both, the view stays.
  act(() => store().setEditorTextState('枯沐', ['枯', '沐'], 1, 0))
  await wait(40)
  for (let count = 0; count < 5; count += 1) press('縮小')
  const view = store().viewport
  press('重做')
  await wait(40)
  expect(store().editorActiveGlyphIndex).toBe(1)
  expect(store().viewport).toEqual(view)

  for (let count = 0; count < 12; count += 1) press('放大')
  act(() => store().setEditorActiveGlyphIndex(0))
  const { zoom } = store().viewport
  press('重做')
  await wait(40)
  expect(store().viewport.zoom).toBeLessThan(zoom)
})

it('says nothing of parts where they cannot be told or put in', async () => {
  const half = glyph('沽', rect('l', 70, 340))
  await show('沽', { glyphs: { 沽: half } })
  expect(parts()).toBeNull()
  cleanup()

  await show('沽', { glyphs: { ...finished, 沽: half } })
  await vi.waitFor(() => expect(parts()).toBeInTheDocument())
  cleanup()

  const withReference = glyph('沽', rect('l', 70, 340))
  withReference.layers!.m!.componentRefs = [
    { glyphId: 'A', x: 0, y: 0, scaleX: 1, scaleY: 1 } as never,
  ]
  await show('沽', { glyphs: { ...finished, 沽: withReference } })
  expect(parts()).toBeNull()
  cleanup()

  act(() => store().setDesignspaceScrubbing(true))
  await show('沽', { glyphs: { ...finished, 沽: half } })
  expect(parts()).toBeNull()
  act(() => store().setDesignspaceScrubbing(false))
})

it('offers the parts in the next master too, when it is empty there', async () => {
  const drawn = glyph('沐', rect('l', 70, 340), rect('r', 350, 930))
  drawn.layerOrder = ['m', 'n']
  drawn.layers!.n = {
    ...drawn.layers!.m!,
    id: 'n',
    name: 'n',
    associatedMasterId: 'n',
    paths: [],
  }
  const source = (id: string) => ({ id, name: id, location: {} })
  await show('沐', {
    glyphs: { 沐: drawn },
    sources: { m: source('m'), n: source('n') } as never,
  })
  expect(parts()).toBeNull()
  await act(async () => store().setActiveMasterId('n'))
  await waitFor(() => expect(parts()).toBeInTheDocument())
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
  expect(button('部件')).toHaveFocus()
})

it('keeps the focus when the right window is folded by key, and back', async () => {
  await show('沐')
  press('收起')
  const folded = document.activeElement as HTMLElement
  expect(folded).toHaveTextContent('這個字')
  fireEvent.click(folded)
  expect(document.activeElement).toHaveAttribute('role', 'tab')
  expect(document.activeElement).toHaveTextContent('這個字')
  // The arrow keys go on moving nodes after a click with the pointer.
  ;(document.activeElement as HTMLElement).blur()
  fireEvent.click(button('收起'), { detail: 1 })
  expect(document.body).toHaveFocus()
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

it('gives a character the whole phone after its last part', async () => {
  width = 390
  await show('沽')
  const { zoom } = store().viewport
  const putAll = async () => {
    for (const count of [1, 2]) {
      await waitFor(() => expect(button('放進來')).toBeEnabled())
      press('放進來')
      await waitFor(() => expect(pathsOf('沽')).toHaveLength(count))
    }
    await waitFor(() => expect(parts()).toBeNull())
  }
  await putAll()
  expect(store().viewport.zoom).toBeGreaterThan(zoom)
  act(() => useStore.temporal.getState().undo())
  await waitFor(() => expect(parts()).toBeInTheDocument())
  expect(store().viewport.zoom).toBeCloseTo(zoom)
  act(() => useStore.temporal.getState().undo())

  // Not when the view was moved.
  fireEvent.keyDown(window, { key: '-' })
  const view = store().viewport
  await putAll()
  expect(store().viewport).toEqual(view)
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
  expect(button('參考字')).toHaveAttribute('aria-pressed', 'false')
  press('設定參考字體')
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})
