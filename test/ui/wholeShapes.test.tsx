// @vitest-environment happy-dom
import '@/lib/registerPaper'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { activeLayer, type FontData, type PathData } from '@/domain'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { setLockedPathIds } from '@/features/editor/locks/contourLocks'
import { useStore } from '@/store'
import type { GlyphwikiPartPlacement } from '@/lib/glyph/glyphwikiComposition'
import { renderWithProviders } from './renderWithProviders'

const { composition } = vi.hoisted(() => ({
  composition: { map: new Map<string, GlyphwikiPartPlacement[]>() },
}))
vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiCompositionMap: async () => composition.map,
}))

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
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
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

const button = (name: string) => screen.queryByRole('button', { name })
const selectedPaths = () => [
  ...new Set(store().selectedNodeIds.map((key) => key.split(':')[0])),
]

it('duplicates whole contours from the bar above the canvas', () => {
  expect(button('再製')).toBeNull()
  act(() => store().setSelectedNodeIds(keysOf('left').slice(1)))
  expect(button('再製')).toBeNull()
  select('left', 'middle', 'right')
  click('再製')
  expect(paths()).toHaveLength(6)
  expect(paths()[3]!.nodes[0]).toMatchObject({ x: 40, y: -40 })
  expect(selectedPaths()).toEqual(
    paths()
      .slice(3)
      .map(({ id }) => id)
  )
  // The copy can be copied again.
  click('再製')
  expect(paths()).toHaveLength(9)
})

it('duplicates from the menu', () => {
  openMenu()
  expect(button('再製')).toHaveProperty('disabled', true)
  select('right')
  const [ofMenu, ofBar] = screen.getAllByRole('button', { name: '再製' })
  fireEvent.click(ofMenu!)
  expect(paths()).toHaveLength(4)
  expect(screen.getAllByRole('button', { name: '再製' })).toEqual([ofBar])
})

// Two boxes on the left, one on the right.
const composeOfTwoParts = () => {
  const place = (char: string, x1: number, x2: number) => ({
    char,
    box: { x1, y1: 156, x2, y2: 176 },
    variant: null,
  })
  composition.map = new Map([
    ['湖', [place('氵', 0, 120), place('胡', 160, 200)]],
  ])
  act(() =>
    useStore.setState((state) => {
      state.fontData!.glyphs.A!.unicodes = ['6E56']
    })
  )
}

it('offers no part of which a contour is locked', async () => {
  composeOfTwoParts()
  const lock = (...ids: string[]) =>
    act(() => setLockedPathIds(store().fontData!.glyphs.A!, new Set(ids)))
  select('left')
  openMenu()
  await screen.findByRole('button', { name: '選取部件「氵」' })
  lock('middle')
  expect(button('選取部件「氵」')).toBeNull()
  lock('right')
  expect(button('選取部件「氵」')).not.toBeNull()
})

it('selects the part that the selected contour belongs to', async () => {
  composeOfTwoParts()
  select('left')
  openMenu()
  const item = await screen.findByRole('button', { name: '選取部件「氵」' })
  fireEvent.click(item)
  expect(selectedPaths()).toEqual(['left', 'middle'])
  expect(screen.queryByRole('button', { name: /選取部件/ })).toBeNull()

  // Without its right half it is not clear any more.
  act(() =>
    useStore.setState((state) => {
      activeLayer(state.fontData!.glyphs.A!).paths.pop()
    })
  )
  openMenu()
  await act(() => new Promise((resolve) => setTimeout(resolve)))
  expect(screen.queryByRole('button', { name: /選取部件/ })).toBeNull()
})
