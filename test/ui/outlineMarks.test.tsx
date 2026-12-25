// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PathData } from '@/domain'
import { openMark } from '@/features/common/qualityCheck/outlineMarksStore'
import { QualityCheckModal } from '@/features/common/qualityCheck/QualityCheckModal'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { setLockedPathIds } from '@/features/editor/locks/contourLocks'
import { ChecksRow } from '@/features/editor/windows/ChecksRow'
import { toggleRow } from '@/features/editor/windows/windowStore'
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
const path = (
  id: string,
  points: Array<[number, number]>,
  closed = true
): PathData => ({
  id,
  closed,
  nodes: points.map(([x, y], index) => ({
    id: `n${index}`,
    x,
    y,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})
// 1 unit off along its lower edge, whose middle is at 50, 0.
const NEARLY = path('nearly', [
  [-100, 0],
  [200, 1],
  [200, 60],
  [-100, 60],
])
const OPEN = path(
  'open',
  [
    [-100, 150],
    [200, 150],
    [200, 260],
    [-100, 170],
  ],
  false
)

let projects = 0
const showFitted = async (...paths: PathData[]) => {
  projects += 1
  const id = `marks-${projects}`
  store().loadProjectState(id, 'P', {
    unitsPerEm: 1000,
    glyphOrder: ['A'],
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'm',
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
            metrics: { width: 500, lsb: 0, rsb: 0 },
          },
        },
      },
    },
  })
  renderWithProviders(
    <QueryClientProvider client={new QueryClient()}>
      <CanvasWorkspace />
      <ChecksRow />
    </QueryClientProvider>
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
  useStore.temporal.getState().clear()
}
const show = async (...paths: PathData[]) => {
  await showFitted(...paths)
  act(() => store().updateViewport(1, 0, 0))
}

beforeEach(() => {
  localStorage.clear()
  toggleRow('checks', true)
})
afterEach(() => {
  cleanup()
  act(() => {
    openMark(null)
    store().closeProjectState()
  })
})

const marks = () =>
  [...document.querySelectorAll('[data-outline-mark]')].map((mark) =>
    mark.getAttribute('data-outline-mark')
  )
const tagOf = (kind: string) => {
  const [, tag] = document
    .querySelector(`[data-outline-mark="${kind}"]`)!
    .querySelectorAll('circle')
  return [tag!.getAttribute('cx'), tag!.getAttribute('cy')].map(Number) as [
    number,
    number,
  ]
}
const send = (type: string, x: number, y: number, init = {}) => {
  const Kind = type.startsWith('pointer') ? PointerEvent : MouseEvent
  const event = new Kind(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    isPrimary: true,
    pointerId: 1,
    pointerType: 'mouse',
    ...init,
  } as PointerEventInit)
  Object.defineProperty(event, 'pageX', { value: x })
  Object.defineProperty(event, 'pageY', { value: y })
  act(() => {
    document.querySelector('canvas')!.dispatchEvent(event)
  })
}
const click = (x: number, y: number) => {
  send('pointerdown', x, y)
  send('pointerup', x, y)
  send('click', x, y)
}
const press = (key: string) => fireEvent.keyDown(document.body, { key })
const box = () => screen.queryByRole('dialog')
const button = (name: string) => screen.getByRole('button', { name })
const paths = () => store().fontData!.glyphs.A!.layers!.m!.paths
const undoSteps = () => useStore.temporal.getState().pastStates.length

it('opens a mark by its tag, keeps the selection and fixes in one step', async () => {
  await show(NEARLY)
  expect(marks()).toEqual(['nearLevel'])
  act(() => store().setSelectedNodeIds(['nearly:n2']))
  click(...tagOf('nearLevel'))
  expect(box()).toHaveAccessibleName('差一點就水平')
  expect(store().selectedNodeIds).toEqual(['nearly:n2'])

  press('Delete')
  expect(paths()[0]!.nodes).toHaveLength(4)
  press('Escape')
  expect(box()).toBeNull()
  expect(store().selectedNodeIds).toEqual(['nearly:n2'])

  click(...tagOf('nearLevel'))
  fireEvent.click(button('修正'))
  expect(paths()[0]!.nodes[1]!.y).toBe(0)
  expect([marks(), box(), undoSteps()]).toEqual([[], null, 1])

  act(() => useStore.temporal.getState().undo())
  expect(marks()).toEqual(['nearLevel'])
  expect(box()).toBeNull()
})

it('closes with a press beside it', async () => {
  await show(NEARLY)
  click(...tagOf('nearLevel'))
  expect(box()).not.toBeNull()
  click(700, 50)
  expect(box()).toBeNull()
})

it('hides what is not a problem and brings it back', async () => {
  await show(NEARLY)
  click(...tagOf('nearLevel'))
  fireEvent.click(button('這不是問題'))
  expect(marks()).toEqual([])
  expect(screen.queryByText('1 個問題')).toBeNull()
  expect(undoSteps()).toBe(0)
  fireEvent.click(button('還原'))
  expect(marks()).toEqual(['nearLevel'])
})

it('lists the same in the card, also for glyphs that are not compared', async () => {
  await show(NEARLY, OPEN)
  expect(screen.getByText('2 個問題')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /輪廓沒有接起來/ }))
  expect(box()).toHaveFocus()
  // It would only hide what keeps the glyph from being sent.
  expect(screen.queryByRole('button', { name: '這不是問題' })).toBeNull()
  fireEvent.keyDown(box()!, { key: 'Escape' })
  expect(box()).toBeNull()
})

it('waits while something is drawn or dragged', async () => {
  await show(NEARLY, OPEN)
  press('p')
  expect(marks()).toEqual([])
  expect(screen.getByText('1 個問題')).toBeInTheDocument()
  press('v')
  expect(marks()).toHaveLength(2)

  // The corner at 200, 60 on a canvas of 800 by 600.
  send('pointerdown', 600, 240, { buttons: 1 })
  send('pointermove', 620, 220, { buttons: 1 })
  send('pointermove', 640, 200, { buttons: 1 })
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(marks()).toEqual([])
  send('pointerup', 640, 200)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(marks()).toContain('open')
})

it('gives way to a comment and to its box', async () => {
  await show(NEARLY)
  act(() =>
    store().addComment('A', { x: 50, y: 0, masterId: 'm' }, '這裡', {
      author: '小華',
    })
  )
  const [x, y] = tagOf('nearLevel')
  expect(x < 450 || y > 300).toBe(true)
  click(x, y)
  expect(box()).toHaveAccessibleName('差一點就水平')
  click(461, 289)
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(box()).toHaveAccessibleName('意見 1')
})

it('leaves the arrow keys alone while a box is in front', async () => {
  await show(NEARLY)
  act(() => store().setSelectedNodeIds(['nearly:n2']))
  click(...tagOf('nearLevel'))
  press('ArrowUp')
  expect(paths()[0]!.nodes[2]!.y).toBe(60)
  press('Escape')
  press('ArrowUp')
  expect(paths()[0]!.nodes[2]!.y).toBe(61)
})

it('keeps the focus near the list after a fix by keyboard', async () => {
  const copy = { ...NEARLY, id: 'copy' }
  await show(
    path('good', [
      [-100, 300],
      [200, 300],
      [200, 360],
      [-100, 360],
    ]),
    path('double', [
      [-100, 300],
      [200, 300],
      [200, 360],
      [-100, 360],
    ]),
    copy
  )
  const rows = () =>
    [...document.querySelectorAll('[data-outline-mark-row]')] as HTMLElement[]
  expect(rows()).toHaveLength(2)
  act(() => rows()[0]!.focus())
  fireEvent.click(rows()[0]!)
  act(() => button('修正').focus())
  await act(async () => fireEvent.click(button('修正')))
  expect(rows()).toHaveLength(1)
  expect(rows()[0]).toHaveFocus()
})

it('lets a point be picked that lies under a mark', async () => {
  await showFitted(NEARLY)
  const reach = 22 / store().viewport.zoom
  // All the places round the mark at 50, 0 where its tag could go.
  const ring = Array.from({ length: 8 }, (_, step): [number, number] => {
    const angle = (step * Math.PI) / 4
    return [50 + Math.cos(angle) * reach, Math.sin(angle) * reach]
  })
  act(() => {
    const { fontData } = store()
    const glyph = fontData!.glyphs.A!
    const layer = glyph.layers!.m!
    useStore.setState({
      fontData: {
        ...fontData!,
        glyphs: {
          A: {
            ...glyph,
            layers: {
              m: { ...layer, paths: [NEARLY, path('ring', ring)] },
            },
          },
        },
      },
    })
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  const [x, y] = tagOf('nearLevel')
  click(x, y)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(box()).toBeNull()
  expect(store().selectedNodeIds).toHaveLength(1)
  expect(store().selectedNodeIds[0]).toMatch(/^ring:/)
})

it('shows none between two masters', async () => {
  await show(NEARLY)
  act(() => {
    const { fontData } = store()
    const glyph = fontData!.glyphs.A!
    const light = glyph.layers!.m!
    useStore.setState({
      fontData: {
        ...fontData!,
        glyphs: {
          A: {
            ...glyph,
            layers: {
              m: light,
              b: { ...light, id: 'b', name: 'b', associatedMasterId: 'b' },
            },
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
          m: { id: 'm', name: 'Light', location: { Weight: 0 } },
          b: { id: 'b', name: 'Bold', location: { Weight: 100 } },
        },
      },
    })
    store().setActiveMasterId('m')
  })
  expect(marks()).toEqual(['nearLevel'])
  act(() => store().setEditLocation({ Weight: 50 }))
  expect(marks()).toEqual([])
  expect(screen.queryByText('1 個問題')).toBeNull()
  act(() => store().setEditLocation({ Weight: 100 }))
  expect(marks()).toEqual(['nearLevel'])
})

it('offers no fix that is not safe', async () => {
  const square = (id: string, x0: number, y0: number, x1: number, y1: number) =>
    path(id, [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ])
  // Two strokes cover it, so turning it would not cut it out.
  await showFitted(
    square('one', -200, -100, 200, 200),
    square('two', -190, -90, 210, 210),
    square('in', -50, 0, 60, 60)
  )
  expect(marks()).toEqual(['covered'])
  click(...tagOf('covered'))
  expect(screen.queryByRole('button', { name: '修正' })).toBeNull()
  expect(button('這不是問題')).toBeInTheDocument()
})

it('restores outline hints from the quality check, all at once', async () => {
  await show(NEARLY)
  click(...tagOf('nearLevel'))
  fireEvent.click(button('這不是問題'))
  renderWithProviders(
    <QualityCheckModal isOpen onClose={() => {}} initialScope="font" />
  )
  const restore = await screen.findByRole(
    'button',
    { name: '全部還原' },
    { timeout: 4000 }
  )
  expect(
    screen.getByText('1 個字有輪廓提示標記過「不是問題」。')
  ).toBeInTheDocument()
  expect(screen.queryByText(/偏得更多時才會再列出/)).toBeNull()
  fireEvent.click(restore)
  expect(marks()).toEqual(['nearLevel'])
})

it('shows none where the outline cannot be changed', async () => {
  await show(NEARLY)
  act(() => useStore.setState({ isDesignspaceScrubbing: true }))
  expect(marks()).toEqual([])
  act(() => useStore.setState({ isDesignspaceScrubbing: false }))
  expect(marks()).toEqual(['nearLevel'])
})

it('goes from the quality check to the place', async () => {
  await show(NEARLY)
  act(() => store().setEditorTextState('', ['other'], 1, 0))
  const close = vi.fn()
  renderWithProviders(
    <QualityCheckModal isOpen onClose={close} initialScope="font" />
  )
  // By its text, as finding a role in the whole modal takes most of a second.
  const go = await screen.findByText('看位置')
  fireEvent.click(go)
  expect(close).toHaveBeenCalled()
  expect(
    screen.getByRole('dialog', { name: '差一點就水平', hidden: true })
  ).toBeInTheDocument()
  expect(store().editorGlyphIds).toEqual(['A'])
})

it('keeps a locked contour as it is and says why', async () => {
  await show(NEARLY)
  const lock = (ids: string[]) =>
    act(() => setLockedPathIds(store().fontData!.glyphs.A!, new Set(ids)))
  lock(['nearly'])
  expect(marks()).toEqual(['nearLevel'])
  click(...tagOf('nearLevel'))
  expect(screen.queryByRole('button', { name: '修正' })).toBeNull()
  expect(box()).toHaveTextContent('這個輪廓鎖定了，先解鎖才能修正。')
  expect(store().fixOutlineFault('A', 'nearLevel/nearly/n0')).toBe(false)
  expect(paths()[0]).toBe(NEARLY)

  lock([])
  fireEvent.click(button('修正'))
  expect(paths()[0]!.nodes[1]!.y).toBe(0)
})
