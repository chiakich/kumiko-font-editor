// @vitest-environment happy-dom
import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { buildReferenceCharPath } = vi.hoisted(() => ({
  buildReferenceCharPath: vi.fn(() => null),
}))
vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/referenceFont/referenceFontStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildReferenceCharPath,
}))
vi.mock('@/lib/referenceFont/referenceFontPersistence', async (original) => ({
  ...(await original<object>()),
  loadReferenceFontRecord: async () => null,
}))
vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiCompositionMap: async () => new Map(),
}))
vi.mock('@/lib/glyph/glyphwikiVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiVariantMap: async () => new Map(),
}))
// The list only renders what fits its size, which is nothing here.
vi.mock(
  '@/features/editor/leftPanel/components/GlyphPreviewStrip',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    GlyphPreviewStrip: ({
      onPreviewGlyphChange,
    }: {
      onPreviewGlyphChange: (glyphId: string) => void
    }) => <button onClick={() => onPreviewGlyphChange('C')}>pick C</button>,
  })
)

import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import {
  closeComparison,
  compareWith,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import { PartsContent } from '@/features/editor/leftPanel/components/PartsContent'
import type { CanvasController } from '@/sceneView/CanvasController'
import { visualizationLayerDefinitions } from '@/sceneView/SceneView'
import { VisualizationLayer } from '@/sceneView/SceneView'
import type { SceneModel } from '@/sceneView/types'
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

const makeGlyph = (id: string) => ({
  id,
  name: id,
  unicodes: [id.codePointAt(0)!.toString(16)],
  activeLayerId: 'L',
  layerOrder: ['L'],
  layers: {
    L: {
      id: 'L',
      name: 'L',
      type: 'master',
      associatedMasterId: 'L',
      paths: [
        {
          id: 'p',
          closed: true,
          nodes: [0, 100, 50].map((x, index) => ({
            id: `n${x}`,
            x,
            y: index * 50,
            kind: 'oncurve',
            segmentType: 'line',
          })),
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 500, lsb: 0, rsb: 0 },
    },
  },
})

beforeEach(() => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: { A: makeGlyph('A'), B: makeGlyph('B'), C: makeGlyph('C') },
  } as never)
  useStore.setState({
    selectedGlyphId: 'A',
    editorGlyphIds: ['A'],
    editorActiveGlyphIndex: 0,
  })
})
afterEach(() => {
  cleanup()
  useCompareStore.setState({ isOpen: false, glyphId: null, offered: null })
  useStore.setState({ referenceFontName: null, referenceFontVisible: false })
  useStore.getState().closeProjectState()
})

it('does not draw the reference font together with the compared character', async () => {
  renderWithProviders(<CanvasWorkspace />)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  // Opening the project forgets the one of the last project.
  act(() => useStore.setState({ referenceFontName: 'Ref' }))
  act(() => compareWith('B'))
  act(() => useStore.setState({ referenceFontVisible: true }))
  expect(buildReferenceCharPath).not.toHaveBeenCalled()
  act(() => closeComparison())
  expect(buildReferenceCharPath).toHaveBeenCalled()

  buildReferenceCharPath.mockClear()
  act(() => useStore.setState({ referenceFontVisible: false }))
  act(() => compareWith('B'))
  act(() => useStore.setState({ referenceFontVisible: true }))
  expect(buildReferenceCharPath).not.toHaveBeenCalled()
  act(() => useStore.getState().deleteGlyphs(['B']))
  expect(buildReferenceCharPath).toHaveBeenCalled()
})

it('changes the character by a click in the list, only while comparing', async () => {
  const user = userEvent.setup()
  const { glyphs } = useStore.getState().fontData!
  renderWithProviders(
    <PartsContent
      isShown
      glyphMap={glyphs}
      glyphs={Object.values(glyphs)}
      selectedGlyph={glyphs.A!}
    />
  )
  const pick = screen.getByRole('button', { name: 'pick C' })
  await user.click(pick)
  expect(useCompareStore.getState()).toMatchObject({
    isOpen: false,
    glyphId: null,
  })
  act(() => compareWith('B'))
  await user.click(pick)
  expect(useCompareStore.getState()).toMatchObject({
    isOpen: true,
    glyphId: 'C',
  })
})

it('moves the fill and the outline on the canvas', () => {
  const calls: unknown[][] = []
  const context = new Proxy({} as Record<string, unknown>, {
    get:
      (_, key) =>
      (...values: unknown[]) =>
        calls.push([key, ...values]),
    set: () => true,
  })
  const outline = new Path2D()
  const fills = [new Path2D(), new Path2D()]
  const model = {
    glyph: { x: 0, y: 0, isEditing: true, isSelected: true },
    activeToolIdentifier: 'hand',
    comparedGlyph: { fills, outline, x: -20, y: 7 },
  } as unknown as SceneModel
  for (const definition of visualizationLayerDefinitions) {
    if (!definition.identifier.startsWith('main.compared.')) continue
    calls.length = 0
    new VisualizationLayer(definition).draw(
      { context, magnification: 1 } as unknown as CanvasController,
      model
    )
    const names = calls.map(([name]) => name)
    expect(calls).toContainEqual(['translate', -20, 7])
    expect(names.indexOf('stroke')).toBeGreaterThan(
      names.lastIndexOf('translate')
    )
    expect(names.filter((name) => name === 'fill')).toHaveLength(
      definition.identifier.endsWith('outline') ? 0 : 2
    )
  }
  expect.hasAssertions()
})
