// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PathData } from '@/domain'
import { openMark } from '@/features/common/qualityCheck/outlineMarksStore'
import { QualityCheckModal } from '@/features/common/qualityCheck/QualityCheckModal'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { GlyphInsightCard } from '@/features/editor/rightPanel/components/GlyphInsightCard'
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
const show = async (...paths: PathData[]) => {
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
      <GlyphInsightCard />
    </QueryClientProvider>
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
  act(() => store().updateViewport(1, 0, 0))
  useStore.temporal.getState().clear()
}

beforeEach(() => localStorage.clear())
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
  expect(screen.queryByText('輪廓有 1 個問題')).toBeNull()
  expect(undoSteps()).toBe(0)
  fireEvent.click(button('還原'))
  expect(marks()).toEqual(['nearLevel'])
})

it('lists the same in the card, also for glyphs that are not compared', async () => {
  await show(NEARLY, OPEN)
  expect(screen.getByText('輪廓有 2 個問題')).toBeInTheDocument()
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
  expect(screen.getByText('輪廓有 1 個問題')).toBeInTheDocument()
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

it('shows none where the outline cannot be changed', async () => {
  await show(NEARLY)
  act(() => useStore.setState({ isDesignspaceScrubbing: true }))
  expect(marks()).toEqual([])
  act(() => useStore.setState({ isDesignspaceScrubbing: false }))
  expect(marks()).toEqual(['nearLevel'])
})

it('goes from the quality check to the place', async () => {
  await show(NEARLY)
  const close = vi.fn()
  renderWithProviders(
    <QualityCheckModal isOpen onClose={close} initialScope="font" />
  )
  const go = await screen.findByRole('button', { name: '看位置' })
  fireEvent.click(go)
  expect(close).toHaveBeenCalled()
  expect(
    screen.getByRole('dialog', { name: '差一點就水平', hidden: true })
  ).toBeInTheDocument()
})
