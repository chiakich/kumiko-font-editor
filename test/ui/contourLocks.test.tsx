// @vitest-environment happy-dom
import '@/lib/registerPaper'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { activeLayer, type FontData, type PathData } from '@/domain'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import type { NodePositionUpdate } from '@/features/common/transform/utils/transformGeometry'
import {
  setLockedPathIds,
  unlockAll,
} from '@/features/editor/locks/contourLocks'
import { Toaster } from '@/components/ui/toaster'
import { toggleRow } from '@/features/editor/windows/windowStore'
import { TransformCard } from '@/features/editor/rightPanel/components/TransformCard'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

vi.hoisted(() => {
  const nothing = () => undefined
  const values: Record<PropertyKey, unknown> = {
    measureText: () => ({ width: 1 }),
    getImageData: () => ({ data: [0] }),
  }
  const drawing = new Proxy(values, {
    get: (target, key) => (key in target ? target[key] : nothing),
    // The canvas gives back what was set, which nothing here needs.
    set: () => true,
  })
  HTMLCanvasElement.prototype.getContext = (() => drawing) as never
  vi.stubGlobal(
    'Path2D',
    class {
      constructor() {
        return new Proxy(this, { get: () => nothing })
      }
    }
  )
})

const makeBox = (id: string, x: number): PathData => ({
  id,
  closed: true,
  nodes: [
    [x, 0],
    [x + 100, 0],
    [x + 100, 100],
    [x, 100],
  ].map(([nodeX, y], index) => ({
    id: `n${index}`,
    x: nodeX!,
    y: y!,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})
const PATHS = [
  makeBox('left', 0),
  makeBox('middle', 200),
  makeBox('right', 400),
]

const store = () => useStore.getState()
const paths = () => activeLayer(store().fontData!.glyphs.A!).paths
const keysOf = (...ids: string[]) =>
  PATHS.filter(({ id }) => ids.includes(id)).flatMap(({ id, nodes }) =>
    nodes.map((node) => `${id}:${node.id}`)
  )
const select = (...ids: string[]) =>
  act(() => store().setSelectedNodeIds(keysOf(...ids)))
const press = (key: string, init = {}) =>
  fireEvent.keyDown(document.body, { key, ...init })
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
const notice = () => screen.queryByText(/已鎖定 \d+ 個輪廓/)?.textContent
const openMenu = () =>
  act(() => {
    document
      .querySelector('canvas')!
      .dispatchEvent(new MouseEvent('contextmenu', { cancelable: true }))
  })

const load = () => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        layerOrder: ['L'],
        layers: {
          L: {
            id: 'L',
            name: 'L',
            type: 'master',
            associatedMasterId: 'L',
            paths: structuredClone(PATHS),
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 500, lsb: 0, rsb: 0 },
          },
        },
      },
    },
  } as unknown as FontData)
  useStore.setState({
    // Nothing is read from the database without a project.
    projectId: null,
    selectedGlyphId: 'A',
    editorGlyphIds: ['A'],
    editorText: 'A',
    editorActiveGlyphIndex: 0,
  })
  useStore.temporal.getState().clear()
}

beforeEach(async () => {
  load()
  renderWithProviders(<CanvasWorkspace />)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
})

it('offers to edit only what is selected, and to get all of it back', () => {
  expect(screen.queryByRole('button', { name: '只編輯這裡' })).toBeNull()
  select('right')
  click('只編輯這裡')
  expect(notice()).toBe('已鎖定 2 個輪廓')
  expect(store().selectedNodeIds).toEqual(keysOf('right'))
  expect(screen.queryByRole('button', { name: '只編輯這裡' })).toBeNull()
  click('全部解鎖')
  expect(notice()).toBeUndefined()
})

it('keeps the locks on Escape', () => {
  select('right')
  press('l')
  press('Escape')
  select()
  press('Escape')
  expect(notice()).toBe('已鎖定 2 個輪廓')
  press('l')
  expect(notice()).toBeUndefined()
})

it('selects, nudges and deletes everything but the locked contours', () => {
  select('right')
  press('L', { shiftKey: true })
  expect(store().selectedNodeIds).toEqual([])
  press('a', { metaKey: true })
  expect(store().selectedNodeIds).toEqual(keysOf('left', 'middle'))
  press('ArrowRight')
  expect(paths().map(({ nodes }) => nodes[0]!.x)).toEqual([1, 201, 400])
  press('Backspace')
  expect(paths().map(({ id }) => id)).toEqual(['right'])
  press('Delete')
  expect(paths()).toHaveLength(1)
  press('z', { metaKey: true })
  expect(paths()).toHaveLength(3)
  expect(store().selectedNodeIds).not.toContain('right:n0')
  expect(notice()).toBe('已鎖定 1 個輪廓')
})

it('can lock everything, to draw over it', () => {
  select('left', 'middle', 'right')
  press('L', { shiftKey: true })
  press('a', { metaKey: true })
  expect(store().selectedNodeIds).toEqual([])
  expect(notice()).toBe('已鎖定 3 個輪廓')
})

it('leaves L to the text tool and to the hand', () => {
  select('right')
  press(' ')
  press('l')
  fireEvent.keyUp(document.body, { key: ' ' })
  expect(notice()).toBeUndefined()
  press('t')
  press('l')
  expect(notice()).toBeUndefined()
})

it('has the locks in the menu of the canvas', () => {
  openMenu()
  const only = { name: '只編輯這裡，鎖定其他' }
  expect(screen.getByRole('button', only)).toBeDisabled()
  expect(screen.queryByRole('button', { name: '全部解鎖' })).toBeNull()
  select('left', 'middle', 'right')
  expect(screen.getByRole('button', only)).toBeDisabled()
  select('left')
  click('鎖定選取的輪廓')
  expect(notice()).toBe('已鎖定 1 個輪廓')
  select('middle')
  openMenu()
  click(only.name)
  expect(notice()).toBe('已鎖定 2 個輪廓')
  openMenu()
  expect(screen.getByRole('button', only)).toBeDisabled()
})

it('emboldens only what is not locked, and nothing when all is', () => {
  toggleRow('offset', true)
  const embolden = vi.fn()
  renderWithProviders(
    <TransformCard
      glyph={store().fontData!.glyphs.A!}
      selectedNodeIds={[]}
      onMoveSelection={() => undefined}
      onPathOperation={() => undefined}
      onOutlineOffset={embolden}
    />
  )
  const button = () => screen.getByRole('button', { name: '加粗' })
  select('right')
  press('l')
  fireEvent.click(button())
  expect(embolden).toHaveBeenLastCalledWith(10, true, ['right'])
  select('right')
  press('L', { shiftKey: true })
  expect(button()).toBeDisabled()
  act(() => unlockAll('A'))
  fireEvent.click(button())
  expect(embolden).toHaveBeenLastCalledWith(10, true, null)
})

it('refuses to combine a shape that has a locked outline', async () => {
  select('left')
  press('L', { shiftKey: true })
  // Drawn later, inside the locked outline.
  const { nodes } = makeBox('hole', 0)
  const hole = {
    id: 'hole',
    closed: true,
    nodes: nodes
      .map((node) => ({ ...node, x: 20 + node.x / 2, y: 20 + node.y / 2 }))
      .reverse(),
  }
  act(() => {
    store().createPath('A', hole)
    store().setSelectedNodeIds([
      ...nodes.map(({ id }) => `hole:${id}`),
      ...keysOf('right'),
    ])
  })
  const combine = vi.fn()
  toggleRow('combine', true)
  const Card = () => (
    <TransformCard
      glyph={useStore((state) => state.fontData!.glyphs.A!)}
      selectedNodeIds={useStore((state) => state.selectedNodeIds)}
      onMoveSelection={() => undefined}
      onPathOperation={combine}
      onOutlineOffset={() => undefined}
    />
  )
  renderWithProviders(
    <>
      <Card />
      <Toaster />
    </>
  )
  click('合併')
  expect(combine).not.toHaveBeenCalled()
  expect(await screen.findByText(/同一個形狀/)).toBeInTheDocument()
  act(() => unlockAll('A'))
  click('合併')
  expect(combine).toHaveBeenCalledWith('union', ['right', 'hole'])
})

const makeInner = (id: string, inset: number, isHole: boolean) => {
  const path = makeBox(id, 0)
  const nodes = path.nodes.map((node) => ({
    ...node,
    x: 400 + inset + (node.x * (100 - 2 * inset)) / 100,
    y: inset + (node.y * (100 - 2 * inset)) / 100,
  }))
  return { ...path, nodes: isHole ? nodes.reverse() : nodes }
}

it.each([
  ['a locked hole stay', ['hole'], ['right']],
  // As in 回, where the innermost hole belongs to the locked outline.
  ['the hole of a locked outline stay', ['ring'], ['right', 'hole']],
])('lets %s when the outline is aligned', (_, lockedIds, movedIds) => {
  act(() => {
    store().createPath('A', makeInner('hole', 10, true))
    store().createPath('A', makeInner('ring', 20, false))
    store().createPath('A', makeInner('innermost', 30, true))
    setLockedPathIds(store().fontData!.glyphs.A!, new Set(lockedIds))
  })
  select('left', 'right')
  const move = vi.fn<(updates: NodePositionUpdate[]) => void>()
  renderWithProviders(
    <TransformCard
      glyph={store().fontData!.glyphs.A!}
      selectedNodeIds={store().selectedNodeIds}
      onMoveSelection={move}
      onPathOperation={() => undefined}
      onOutlineOffset={() => undefined}
    />
  )
  click('靠左對齊')
  expect([
    ...new Set(move.mock.lastCall![0].map(({ pathId }) => pathId)),
  ]).toEqual(movedIds)
})
