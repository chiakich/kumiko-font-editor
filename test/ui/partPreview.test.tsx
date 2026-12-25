// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { activeLayer, type GlyphData } from '@/domain'
import { GlyphPreviewCard } from '@/features/editor/leftPanel/components/GlyphPreviewCard'
import { useStore } from '@/store'
import type { GlobalState } from '@/store/types'
import { renderWithProviders } from './renderWithProviders'

vi.stubGlobal('Path2D', class {})
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  }
)
// Where every point counts as inside, both contours make one part.
let isInside = true
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === 'isPointInPath'
          ? () => isInside
          : () => undefined,
  }) as never
)

const square = (id: string, from: number, to: number) => ({
  id,
  closed: true,
  nodes: [
    [from, from],
    [to, from],
    [to, to],
    [from, to],
  ].map(([x, y], index) => ({
    id: `n${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})

const makeGlyph = (id: string, paths: ReturnType<typeof square>[]) =>
  ({
    id,
    name: id,
    activeLayerId: 'm',
    layerOrder: ['m'],
    layers: {
      m: {
        id: 'm',
        name: 'm',
        type: 'master',
        paths,
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 0 },
      },
    },
  }) as unknown as GlyphData

afterEach(() => {
  cleanup()
  isInside = true
  useStore.setState({ isDesignspaceScrubbing: false })
  useStore.getState().closeProjectState()
})

const openGlyph = (state: Partial<GlobalState> = {}) => {
  const glyphs = {
    A: makeGlyph('A', [square('own', 0, 50)]),
    口: makeGlyph('口', [square('outer', 0, 600), square('inner', 100, 500)]),
  }
  useStore.getState().loadProjectState('p', 'P', { unitsPerEm: 1000, glyphs })
  useStore.setState({ selectedGlyphId: 'A', ...state })
  useStore.temporal.getState().clear()
  const { container } = renderWithProviders(
    <GlyphPreviewCard glyph={glyphs['口']} glyphMap={glyphs} />
  )
  return container.querySelector('canvas')!
}
const openAndClick = (state?: Partial<GlobalState>) => {
  const canvas = openGlyph(state)
  fireEvent.pointerDown(canvas, { clientX: 1, clientY: 1 })
  fireEvent.pointerUp(canvas, { clientX: 1, clientY: 1 })
}
const frameAll = (canvas: HTMLElement) => {
  fireEvent.pointerDown(canvas, { clientX: 0, clientY: 0 })
  fireEvent.pointerMove(canvas, { clientX: 5, clientY: 5 })
  fireEvent.pointerUp(canvas, { clientX: 5, clientY: 5 })
}
const framedButton = () => screen.getByRole('button', { name: '放進框選的' })

it('selects a part that is copied in, in one undo step', () => {
  openAndClick()
  const { fontData, selectedNodeIds } = useStore.getState()
  const [own, ...added] = activeLayer(fontData!.glyphs.A!).paths
  expect(own!.id).toBe('own')
  expect(added).toHaveLength(2)
  expect(selectedNodeIds).toEqual(
    added.flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
  )
  expect(useStore.temporal.getState().pastStates).toHaveLength(1)
})

it('copies nothing while an instance between masters is shown', () => {
  openAndClick({ isDesignspaceScrubbing: true })
  const { fontData } = useStore.getState()
  expect(activeLayer(fontData!.glyphs.A!).paths).toHaveLength(1)
  expect(useStore.temporal.getState().pastStates).toHaveLength(0)
})

it('puts what is framed into the glyph that is being drawn', () => {
  isInside = false
  const canvas = openGlyph({
    editorGlyphIds: ['A'],
    workspaceView: 'editor',
  })
  expect(framedButton()).toBeDisabled()
  frameAll(canvas)
  expect(useStore.getState().componentGhostPaths).toHaveLength(2)

  fireEvent.click(framedButton())
  const { fontData, selectedGlyphId, editorGlyphIds, componentGhostPaths } =
    useStore.getState()
  expect(activeLayer(fontData!.glyphs.A!).paths).toHaveLength(3)
  expect([selectedGlyphId, ...editorGlyphIds]).toEqual(['A', 'A'])
  expect(componentGhostPaths).toBeNull()
  expect(useStore.temporal.getState().pastStates).toHaveLength(1)
  // Not a second time by accident.
  expect(framedButton()).toBeDisabled()
})

it('puts nothing framed into an instance between masters', () => {
  isInside = false
  frameAll(openGlyph({ isDesignspaceScrubbing: true }))
  expect(framedButton()).toBeDisabled()
})
