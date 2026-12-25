// @vitest-environment happy-dom
import { act, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { GlyphData, GlyphHint } from '@/domain'
import { GlyphHeader } from '@/features/editor/windows/GlyphHeader'
import i18n from '@/i18n'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const glyph = (hints: GlyphHint[]): GlyphData => ({
  id: 'uni6709',
  name: 'uni6709',
  unicodes: ['6709'],
  activeLayerId: 'm',
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      paths: [
        {
          id: 'p',
          closed: true,
          nodes: [
            { id: 'a', x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
            { id: 'b', x: 100, y: 0, kind: 'oncurve', segmentType: 'line' },
            { id: 'c', x: 100, y: 100, kind: 'oncurve', segmentType: 'line' },
          ],
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
      hints,
    },
  },
})

const show = (item: GlyphData) => {
  useStore
    .getState()
    .loadProjectState('p', 'P', { glyphs: { [item.id]: item } })
  renderWithProviders(<GlyphHeader glyph={item} onColorChange={() => {}} />)
}

afterEach(async () => {
  useStore.getState().closeProjectState()
  await act(() => i18n.changeLanguage('zh-TW'))
})

it('says which parts of a character are not shown', async () => {
  show(glyph([{ type: 'Corner' }, { type: 'Cap' }, { type: 'Stem' }]))
  expect(screen.getByText(/用了 Glyphs 的轉角部件和筆端部件，/)).toBeVisible()
  await act(() => i18n.changeLanguage('en'))
  expect(
    screen.getByText(/uses corner components and cap components from Glyphs/)
  ).toBeVisible()
})

it('says nothing where all is shown', () => {
  show(glyph([{ type: 'Stem' }]))
  expect(screen.queryByText(/Glyphs/)).toBeNull()
})
