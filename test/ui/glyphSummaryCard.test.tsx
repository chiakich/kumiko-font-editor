// @vitest-environment happy-dom

import { screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { GlyphSummaryCard } from '@/features/common/glyphInspector/components/GlyphSummaryCard'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const makeGlyph = (isDrawn: boolean): GlyphData => ({
  id: 'uni6C38',
  name: 'uni6C38',
  unicodes: ['6C38'],
  activeLayerId: 'm',
  layerOrder: ['m'],
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      associatedMasterId: 'm',
      paths: isDrawn
        ? [
            {
              id: 'p',
              closed: true,
              nodes: [0, 100, 200].map((x, index) => ({
                id: `n${index}`,
                x,
                y: index * 50,
                kind: 'oncurve',
                segmentType: 'line',
              })),
            },
          ]
        : [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
})

const show = (glyph: GlyphData) => {
  useStore.getState().loadProjectState('p', 'P', {
    glyphs: { [glyph.id]: glyph },
    glyphOrder: [glyph.id],
  })
  const noop = () => {}
  return renderWithProviders(
    <GlyphSummaryCard
      activeLayer={glyph.layers!.m}
      availableLayers={[]}
      glyph={glyph}
      workspaceView="overview"
      onDeleteGlyph={noop}
      onEnterEditor={noop}
      onGlyphColorChange={noop}
      onLayerChange={noop}
    />
  )
}

afterEach(() => useStore.getState().closeProjectState())

it('shows the character until the glyph is drawn', () => {
  show(makeGlyph(false))
  expect(screen.getAllByText('永')).toHaveLength(2)
})

it('shows the outlines of a drawn glyph', () => {
  const { container } = show(makeGlyph(true))
  expect(screen.getAllByText('永')).toHaveLength(1)
  expect(container.querySelector('svg path[fill="currentColor"]')).toBeTruthy()
})

it('shows the name of a glyph that cannot be seen', () => {
  show({
    ...makeGlyph(false),
    id: 'uni3000',
    name: 'ideographicspace',
    unicodes: ['3000'],
  })
  expect(screen.getByText('ideographicspace')).toBeTruthy()
})
