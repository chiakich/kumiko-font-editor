// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { useOverviewGlyphPreviews } from '@/features/fontOverview/hooks/useOverviewGlyphPreviews'
import { makePath, on } from '@/lib/curves/testOutlines'
import { useStore } from '@/store'

const makeLayer = (id: string, size: number): GlyphLayerData => ({
  id,
  name: id,
  type: id === 'light' ? 'master' : 'backup',
  associatedMasterId: 'light',
  paths: [makePath([on(0, 0), on(size, 0), on(size, size), on(0, size)])],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 400, lsb: 0, rsb: 0 },
})
const GLYPH: GlyphData = {
  id: 'A',
  name: 'A',
  activeLayerId: 'old',
  layerOrder: ['light', 'old'],
  layers: { light: makeLayer('light', 200), old: makeLayer('old', 300) },
}

const store = () => useStore.getState()

beforeEach(() => {
  store().loadProjectState('project-a', 'Project A', { glyphs: { A: GLYPH } })
})
afterEach(() => {
  cleanup()
  store().closeProjectState()
})

it('draws the master that batch edits change, not an open backup', async () => {
  const { result } = renderHook(() => {
    const state = useStore()
    return useOverviewGlyphPreviews({
      activeMasterId: state.activeMasterId,
      glyphEditTimes: state.glyphEditTimes,
      glyphIds: ['A'],
      glyphMap: state.fontData?.glyphs ?? {},
      unitsPerEm: 1000,
    })
  })
  const drawn = () => result.current.A?.shapes[0]?.d
  await waitFor(() => expect(drawn()).toContain('200'))
  expect(drawn()).not.toContain('300')
  act(() => store().applyBatchOutlineOffset(['A'], 10))
  await waitFor(() => expect(drawn()).toContain('210'))
})
