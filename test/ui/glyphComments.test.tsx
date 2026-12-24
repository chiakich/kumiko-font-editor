// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GlyphComment } from '@/domain'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { CommentsRow } from '@/features/editor/windows/CommentsRow'
import { toggleRow } from '@/features/editor/windows/windowStore'
import {
  cancelAdjusting,
  finishAdjusting,
  startAdjusting,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'
import type { Stroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const nothing = () => {}
const drawing = new Proxy({} as Record<PropertyKey, unknown>, {
  get: (target, key) =>
    key in target
      ? target[key]
      : key === 'measureText'
        ? () => ({ width: 1 })
        : nothing,
})
vi.stubGlobal(
  'Path2D',
  class {
    constructor() {
      return new Proxy(this, { get: () => nothing })
    }
  }
)
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  drawing as never
)
vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
  new DOMRect(0, 0, 800, 600)
)

const store = () => useStore.getState()
const master = (id: string) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths: [
    {
      id: 'p',
      closed: false,
      nodes: [0, 100].map((x) => ({
        id: `n${x}`,
        x,
        y: 0,
        kind: 'oncurve' as const,
        segmentType: 'line' as const,
      })),
    },
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 500, lsb: 0, rsb: 0 },
})
// Its upper edge runs through the pin of a comment.
const LINE: Stroke = {
  line: [
    { kind: 'oncurve', x: -300, y: 171 },
    { kind: 'oncurve', x: 350, y: 171 },
  ],
  weight: { x: 60, y: 80 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
}
const comment = (id: string, rest: Partial<GlyphComment> = {}) => ({
  id,
  text: id,
  x: 200,
  y: 200,
  masterId: 'light',
  created: `2026-01-0${id.length}T00:00:00Z`,
  author: '小華',
  ...rest,
})
const openFont = (comments?: GlyphComment[]) =>
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphOrder: ['A'],
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layers: { light: master('light'), bold: master('bold') },
        ...(comments && { comments }),
      },
    },
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: 'Weight',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
      ],
      mappings: [],
    },
    sources: {
      light: { id: 'light', name: 'Light', location: { Weight: 0 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 100 } },
    },
  })

function Card() {
  const glyph = useStore((state) => state.fontData?.glyphs.A)
  return glyph ? <CommentsRow glyph={glyph} /> : null
}

const show = async (comments?: GlyphComment[]) => {
  toggleRow('comments', true)
  openFont(comments)
  act(() => store().setActiveMasterId('light'))
  // Nothing to load for it from the database.
  useStore.setState({ projectId: null })
  renderWithProviders(
    <QueryClientProvider client={new QueryClient()}>
      <CanvasWorkspace />
      <Card />
    </QueryClientProvider>
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  act(() => store().updateViewport(1, 0, 0))
  useStore.temporal.getState().clear()
}

beforeEach(() => {
  localStorage.clear()
  useStore.setState({ commentName: '', showDoneComments: false })
})
afterEach(() => {
  cleanup()
  store().closeProjectState()
})

// The canvas is 800 by 600 at 100%, with the glyph at its middle.
const at = (x: number, y: number) => {
  const pin = document.querySelector('canvas')!
  const originX = 400
  return { target: pin, x: originX + x, y: 300 - y }
}
const send = (type: string, x: number, y: number, pointerType = 'mouse') => {
  const place = at(x, y)
  const Kind = type.startsWith('pointer') ? PointerEvent : MouseEvent
  const event = new Kind(type, {
    bubbles: true,
    cancelable: true,
    clientX: place.x,
    clientY: place.y,
    isPrimary: true,
    pointerId: 1,
    pointerType,
  } as PointerEventInit)
  for (const [key, value] of [
    ['pageX', place.x],
    ['pageY', place.y],
  ] as const) {
    Object.defineProperty(event, key, { value })
  }
  act(() => {
    place.target.dispatchEvent(event)
  })
}
const click = (x: number, y: number) => {
  send('pointerdown', x, y)
  send('pointerup', x, y)
  send('click', x, y)
}
const pins = () =>
  [...document.querySelectorAll('[data-comment-pin]')].map(
    (pin) => pin.textContent
  )
const box = () => screen.queryByRole('dialog')
const comments = () => store().fontData!.glyphs.A!.comments
const type = (name: string, text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), {
    target: { value: text },
  })
const enter = (name: string, init = {}) =>
  fireEvent.keyDown(screen.getByRole('textbox', { name }), {
    key: 'Enter',
    ...init,
  })

it('adds a comment where the menu was opened, and undoes it in one step', async () => {
  await show()
  expect(screen.getByText('沒有')).toBeInTheDocument()
  const { x } = store().viewport.pan
  expect(x).toBe(0)
  send('contextmenu', 120, 80)
  fireEvent.click(screen.getByRole('button', { name: '在這裡加意見' }))
  expect(pins()).toEqual(['+'])

  type('你的名字', '小明')
  type('哪裡要改、怎麼改？', '這裡太細')
  enter('哪裡要改、怎麼改？', { keyCode: 229 })
  expect(comments()).toBeUndefined()
  enter('哪裡要改、怎麼改？')
  expect(comments()).toMatchObject([
    { text: '這裡太細', author: '小明', masterId: 'light', y: 80 },
  ])
  expect(box()).toBeNull()
  expect(pins()).toEqual(['1'])
  expect(screen.getByText('這裡太細')).toBeTruthy()

  fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
  expect(comments()).toBeUndefined()

  // The name is asked for once.
  send('contextmenu', 120, 80)
  fireEvent.click(screen.getByRole('button', { name: '在這裡加意見' }))
  expect(screen.queryByRole('textbox', { name: '你的名字' })).toBeNull()
})

it('places one with the button, in one click that changes nothing else', async () => {
  await show()
  act(() => store().setSelectedNodeIds(['p:n100']))
  fireEvent.click(screen.getByRole('button', { name: '加意見' }))
  click(-200, 100)
  expect(store().openedComment?.place).toMatchObject({ masterId: 'light' })
  expect(store().selectedNodeIds).toEqual(['p:n100'])
  expect(screen.queryByText('點一下字上要說明的地方')).toBeNull()
  // An empty one goes away with the next click.
  click(-300, 200)
  expect(box()).toBeNull()
})

const pinPlace = (id: string) => {
  const pin = document.querySelectorAll<HTMLElement>('[data-comment-pin]')
  const index = pins().indexOf(id)
  const [, x, y] = pin[index]!.style.transform.match(
    /translate\((.+)px, (.+)px\)/
  )!
  return { x: Number(x) + 11 - 400, y: 300 - (Number(y) + 11) }
}

it('opens a pin with a click, but not over a point or after a drag', async () => {
  await show([comment('a')])
  const { x, y } = pinPlace('1')
  act(() => store().setSelectedNodeIds(['p:n0', 'p:n100']))
  send('pointerdown', x, y)
  send('click', x + 40, y)
  expect(box()).toBeNull()

  click(x, y)
  expect(box()?.getAttribute('aria-label')).toBe('意見 1')
  expect(store().selectedNodeIds).toEqual(['p:n0', 'p:n100'])
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(box()).toBeNull()

  act(() => {
    const path = store().fontData!.glyphs.A!.layers!.light!.paths[0]!
    store().updateNodePositions('A', [
      {
        pathId: path.id,
        nodeId: 'n100',
        newPos: { x: 200 + 11, y: 200 + 11 },
      },
    ] as never)
  })
  click(x, y)
  expect(box()).toBeNull()
})

it('opens a pin over a stroke, but not over a point of its centre line', async () => {
  await show([comment('a')])
  const { x, y } = pinPlace('1')
  let id = ''
  act(() => {
    id = store().addStroke('A', LINE)!
  })
  const keys = () => [...store().selectedNodeIds]
  for (const isSelected of [true, false]) {
    act(() => {
      if (!isSelected) store().setSelectedNodeIds([])
    })
    const before = keys()
    click(x, y)
    expect(box()?.getAttribute('aria-label')).toBe('意見 1')
    expect(keys()).toEqual(before)
    fireEvent.keyDown(document.body, { key: 'Escape' })
  }

  const line = [
    LINE.line[0]!,
    { kind: 'oncurve' as const, x: 211, y: 211 },
    LINE.line[1]!,
  ]
  act(() => {
    store().updateStrokes('A', [{ pathId: id, stroke: { ...LINE, line } }])
    const path = store().fontData!.glyphs.A!.layers!.light!.paths.at(-1)!
    store().setSelectedNodeIds(path.nodes.map((node) => `${id}:${node.id}`))
  })
  click(x, y)
  expect(box()).toBeNull()
})

it('leaves the glyph alone when Delete is pressed for an open comment', async () => {
  await show([comment('a')])
  const { x, y } = pinPlace('1')
  const points = () =>
    store().fontData!.glyphs.A!.layers!.light!.paths[0]?.nodes.length ?? 0
  act(() => store().setSelectedNodeIds(['p:n100']))
  click(x, y)
  fireEvent.keyDown(document.body, { key: 'Backspace' })
  fireEvent.keyDown(document.body, { key: 'Delete' })
  expect(points()).toBe(2)

  click(100, 0)
  expect(store().selectedNodeIds).toEqual(['p:n100'])
  fireEvent.keyDown(document.body, { key: 'Backspace' })
  expect(points()).toBe(1)
})

it('ends the adjusting of a picture first, and goes back to the tool before it', async () => {
  await show()
  const tool = (name: string) => screen.getByRole('button', { name })
  const isAdjusting = () =>
    useTracingImageStore.getState().adjustedFrom !== null
  const record = { box: { x: 0, y: 0, width: 9, height: 9 } }
  const add = () => screen.getByRole('button', { name: /^(取消)?加意見/ })
  const leave = [
    () => fireEvent.keyDown(document.body, { key: 'Escape' }),
    () => fireEvent.click(add()),
    () => click(-200, 100),
  ]
  for (const end of leave) {
    fireEvent.keyDown(document.body, { key: 'v' })
    act(() => {
      useTracingImageStore.setState({ record } as never)
      startAdjusting()
    })
    expect(isAdjusting()).toBe(true)
    fireEvent.click(add())
    expect(isAdjusting()).toBe(false)
    expect(tool('平移').getAttribute('aria-pressed')).toBe('true')
    end()
    expect(tool('選取').getAttribute('aria-pressed')).toBe('true')
    act(() => store().openComment(null))
  }
  // The other way round.
  for (const end of [finishAdjusting, cancelAdjusting]) {
    fireEvent.click(add())
    act(startAdjusting)
    act(end)
    expect(screen.queryByText('點一下字上要說明的地方')).toBeNull()
    expect(tool('選取').getAttribute('aria-pressed')).toBe('true')
  }
})

it('leaves pins alone while drawing', async () => {
  await show([comment('a')])
  const { x, y } = pinPlace('1')
  fireEvent.keyDown(document.body, { key: 'p' })
  click(x, y)
  expect(box()).toBeNull()
})

it('answers and finishes from the list, and hides what is done', async () => {
  useStore.setState({ commentName: '小明' })
  await show([comment('a'), comment('bb', { author: '小明' })])
  const row = screen.getByRole('button', { name: /^1\. a/ })
  row.focus()
  fireEvent.click(row)
  expect(document.activeElement).toBe(box())
  expect(screen.queryByRole('button', { name: '刪除' })).toBeNull()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(row)

  fireEvent.click(row)
  type('回覆', '改好了')
  fireEvent.click(screen.getByRole('button', { name: '完成' }))
  expect(comments()![0]).toMatchObject({
    done: true,
    doneBy: '小明',
    replies: [{ text: '改好了' }],
  })
  expect(useStore.temporal.getState().pastStates).toHaveLength(1)
  // The number of the other stays.
  expect(pins()).toEqual(['2'])

  fireEvent.click(screen.getByRole('button', { name: '顯示已完成的 1 則' }))
  expect(pins()).toEqual(['✓', '2'])
  fireEvent.click(screen.getByRole('button', { name: /^✓ a/ }))
  fireEvent.click(screen.getByRole('button', { name: '重新打開' }))
  expect(comments()![0]!.done).toBe(false)
})

it('does not lose a reply that was typed before the name', async () => {
  await show([comment('a')])
  fireEvent.click(screen.getByRole('button', { name: /^1\. a/ }))
  type('回覆', '改好了')
  fireEvent.click(screen.getByRole('button', { name: '完成' }))
  expect(comments()![0]!.done).toBeUndefined()
  expect(document.activeElement).toBe(
    screen.getByRole('textbox', { name: '你的名字' })
  )
  type('你的名字', '小明')
  fireEvent.click(screen.getByRole('button', { name: '完成' }))
  expect(comments()![0]).toMatchObject({
    done: true,
    replies: [{ text: '改好了', author: '小明' }],
  })
  expect(store().commentName).toBe('小明')
})

it('edits and deletes only what is one’s own', async () => {
  useStore.setState({ commentName: '小明' })
  await show([comment('a', { author: '小明' })])
  fireEvent.click(screen.getByRole('button', { name: /^1\. a/ }))
  fireEvent.click(screen.getByRole('button', { name: '編輯' }))
  type('編輯', '')
  expect(
    screen.getByRole<HTMLTextAreaElement>('textbox', { name: '編輯' }).value
  ).toBe('')
  type('編輯', '太粗')
  enter('編輯')
  expect(comments()![0]!.text).toBe('太粗')
  fireEvent.click(screen.getByRole('button', { name: '刪除' }))
  expect(comments()).toBeUndefined()
  expect(box()).toBeNull()
})

it('goes to the master that a comment was written on', async () => {
  await show([comment('a', { masterId: 'bold' })])
  expect(screen.getByText(/寫在 Bold/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^1\. a/ }))
  expect(store().activeMasterId).toBe('bold')
  expect(screen.queryByText(/寫在 Bold/)).toBeNull()
})

it('can be read but not added between two masters', async () => {
  await show([comment('a')])
  act(() => store().setEditLocation({ Weight: 50 }))
  expect(screen.queryByRole('button', { name: '加意見' })).toBeNull()
  expect(pins()).toEqual(['1'])
  const { x, y } = pinPlace('1')
  click(x, y)
  expect(box()).toBeTruthy()
})

it('shows text of others as it is written', async () => {
  const text = `<img src=x onerror="alert(1)">${'長'.repeat(5000)}`
  await show([comment('a', { text, created: '昨天', author: '' })])
  fireEvent.click(screen.getByRole('button', { name: /^1\. </ }))
  expect(box()!.querySelector('img')).toBeNull()
  expect(box()!.textContent!.length).toBeLessThan(2200)
  expect(box()!.textContent).toContain('未署名')
})

it('opens the menu under a finger that rests, and keeps it when lifted', async () => {
  await show()
  vi.useFakeTimers()
  try {
    send('pointerdown', -100, 150, 'touch')
    act(() => void vi.advanceTimersByTime(700))
    send('pointerup', -100, 150, 'touch')
    send('click', -100, 150)
    expect(screen.getByRole('button', { name: '在這裡加意見' })).toBeTruthy()

    send('click', -100, 150)
    expect(screen.queryByRole('button', { name: '在這裡加意見' })).toBeNull()
    send('pointerdown', -100, 150, 'touch')
    send('pointermove', -80, 150, 'touch')
    act(() => void vi.advanceTimersByTime(700))
    expect(screen.queryByRole('button', { name: '在這裡加意見' })).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('uses nothing in the menu that opened under the finger', async () => {
  await show()
  act(() => store().setSelectedNodeIds(['p:n0', 'p:n100']))
  const cut = () => screen.queryByRole('button', { name: /剪下/ })
  const points = () =>
    store().fontData!.glyphs.A!.layers!.light!.paths[0]?.nodes.length ?? 0
  const rest = () => {
    vi.useFakeTimers()
    send('pointerdown', -100, 150, 'touch')
    act(() => void vi.advanceTimersByTime(700))
    vi.useRealTimers()
    send('pointerup', -100, 150, 'touch')
  }
  rest()
  fireEvent.click(cut()!)
  expect(cut()).toBeTruthy()
  expect(points()).toBe(2)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(cut()).toBeNull()
  expect(store().selectedNodeIds).toHaveLength(2)

  // Without that click, the next tap counts.
  rest()
  fireEvent.pointerDown(cut()!, { pointerType: 'touch', isPrimary: true })
  fireEvent.click(cut()!)
  await act(async () => {})
  expect(cut()).toBeNull()
})
