// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { readLiveGlyph } from '@/features/editor/proof/liveOutline'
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

// Frames can still be drawn after a test ends.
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

const makeGlyph = (id: string) => ({
  id,
  name: id,
  activeLayerId: 'L',
  layers: {
    L: {
      id: 'L',
      name: 'L',
      type: 'master',
      associatedMasterId: 'L',
      paths: [
        {
          id: 'p',
          closed: false,
          nodes: [0, 100].map((x) => ({
            id: `n${x}`,
            x,
            y: 0,
            kind: 'oncurve',
            segmentType: 'line',
          })),
        },
      ],
      components: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 500, lsb: 0, rsb: 0 },
    },
  },
})

beforeEach(async () => {
  useStore.setState({
    fontData: {
      unitsPerEm: 1000,
      glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
    },
    selectedGlyphId: 'A',
    editorGlyphIds: ['A', 'B'],
    editorText: 'AB',
    editorActiveGlyphIndex: 0,
    selectedNodeIds: [],
    selectedSegment: null,
  } as never)
  renderWithProviders(<CanvasWorkspace />)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
})

afterEach(() => {
  cleanup()
})

const send = (type: string, x: number) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true })
  for (const key of ['pageX', 'clientX', 'pageY', 'clientY']) {
    Object.defineProperty(event, key, { value: key.endsWith('X') ? x : 0 })
  }
  act(() => {
    document.querySelector('canvas')!.dispatchEvent(event)
  })
}

const activeIndex = () => useStore.getState().editorActiveGlyphIndex

const findNeighbour = () => {
  for (let x = -900; x < 900; x += 5) {
    send('click', x)
    if (activeIndex() === 1) {
      act(() => useStore.getState().setEditorActiveGlyphIndex(0))
      return x
    }
  }
  throw new Error('no neighbour')
}

it('goes to a glyph that is clicked, not one where a drag ends', () => {
  const x = findNeighbour()
  for (const start of [x - 200, x + 60]) {
    send('pointerdown', start)
    send('click', x)
    expect(activeIndex()).toBe(0)
  }
  send('pointerdown', x + 1)
  send('click', x)
  expect(activeIndex()).toBe(1)
})

it('changes no nodes while space is held', () => {
  const nodesOf = () =>
    useStore.getState().fontData!.glyphs.A!.layers!.L!.paths[0]!.nodes.length
  act(() => useStore.getState().setSelectedNodeIds(['p:n100']))
  fireEvent.keyDown(document.body, { key: ' ' })
  fireEvent.keyDown(document.body, { key: 'Backspace' })
  fireEvent.keyDown(document.body, { key: 'a', metaKey: true })
  fireEvent.keyUp(document.body, { key: ' ' })
  expect(nodesOf()).toBe(2)
  expect(useStore.getState().selectedNodeIds).toEqual(['p:n100'])
  fireEvent.keyDown(document.body, { key: 'Backspace' })
  expect(nodesOf()).toBe(1)
})

it('places the text cursor when the hand moves a little', () => {
  const x = findNeighbour()
  fireEvent.keyDown(document.body, { key: 't' })
  act(() => useStore.getState().setEditorTextCursorIndex(0))
  send('pointerdown', x + 8)
  send('click', x)
  expect(useStore.getState().editorTextCursorIndex).toBe(1)
  expect(document.activeElement?.tagName).toBe('TEXTAREA')
})

it('undoes nothing while the pointer is down', () => {
  const layerWidth = () =>
    useStore.getState().fontData!.glyphs.A!.layers!.L!.metrics.width
  const pressUndo = () =>
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
  const press = (type: string) =>
    act(() => {
      document
        .querySelector('canvas')!
        .dispatchEvent(
          new PointerEvent(type, { bubbles: true, isPrimary: true })
        )
    })
  act(() => useStore.getState().updateGlyphMetrics('A', { width: 700 }))
  press('pointerdown')
  pressUndo()
  expect(layerWidth()).toBe(700)
  press('pointerup')
  pressUndo()
  expect(layerWidth()).toBe(500)
})

const openPen = (nodeId: string) => {
  fireEvent.keyDown(document.body, { key: 'p' })
  act(() => useStore.getState().setSelectedNodeIds([`p:${nodeId}`]))
}

it.each([
  ['the last point', 'n100', 'n0'],
  ['the first point', 'n0', 'n100'],
])('goes on with the pen after %s is deleted', (_, deleted, next) => {
  openPen(deleted)
  fireEvent.keyDown(document.body, { key: 'Backspace' })
  expect(useStore.getState().selectedNodeIds).toEqual([`p:${next}`])
})

it('keeps the shape on Delete, and not on Alt+Delete', () => {
  const handles = [
    { id: 'a', x: 100, y: 60, kind: 'offcurve' },
    { id: 'b', x: 200, y: 60, kind: 'offcurve' },
    { id: 'c', x: 300, y: 0, kind: 'oncurve', segmentType: 'cubic' },
  ]
  const deletePoint = (altKey: boolean) => {
    act(() => {
      useStore.setState((state) => {
        const [path] = makeGlyph('A').layers.L.paths
        state.fontData!.glyphs.A!.layers!.L!.paths = [
          { ...path!, nodes: [...path!.nodes, ...handles] },
        ] as never
      })
      useStore.getState().setSelectedNodeIds(['p:n100'])
    })
    fireEvent.keyDown(document.body, { key: 'Delete', altKey })
    const { layers } = useStore.getState().fontData!.glyphs.A!
    return layers!.L!.paths[0]!.nodes.map(({ id }) => id)
  }
  expect(deletePoint(false)).toEqual(['n0', 'a', 'b', 'c'])
  expect(deletePoint(true)).toEqual(['n0', 'c'])
})

it('tells the proof what is being dragged', () => {
  const press = (type: string) =>
    act(() => {
      document
        .querySelector('canvas')!
        .dispatchEvent(
          new PointerEvent(type, { bubbles: true, isPrimary: true })
        )
    })
  expect(readLiveGlyph()).toBeNull()
  press('pointerdown')
  expect(readLiveGlyph()?.glyphId).toBe('A')
  press('pointerup')
  expect(readLiveGlyph()).toBeNull()
})
