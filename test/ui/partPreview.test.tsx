// @vitest-environment happy-dom
import { cleanup, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { activeLayer, type GlyphData } from '@/domain'
import { GlyphReadonlyReference } from '@/features/editor/leftPanel/components/GlyphReadonlyReference'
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
// Every point counts as inside, so both contours make one part.
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === 'isPointInPath'
          ? () => true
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
  useStore.setState({ isDesignspaceScrubbing: false })
  useStore.getState().closeProjectState()
})

const openAndClick = (state: Partial<GlobalState> = {}) => {
  const glyphs = {
    A: makeGlyph('A', [square('own', 0, 50)]),
    口: makeGlyph('口', [square('outer', 0, 600), square('inner', 100, 500)]),
  }
  useStore.getState().loadProjectState('p', 'P', { unitsPerEm: 1000, glyphs })
  useStore.setState({ selectedGlyphId: 'A', ...state })
  useStore.temporal.getState().clear()
  const { container } = renderWithProviders(
    <GlyphReadonlyReference glyph={glyphs['口']} glyphMap={glyphs} />
  )
  const canvas = container.querySelector('canvas')!
  fireEvent.pointerDown(canvas, { clientX: 1, clientY: 1 })
  fireEvent.pointerUp(canvas, { clientX: 1, clientY: 1 })
}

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
