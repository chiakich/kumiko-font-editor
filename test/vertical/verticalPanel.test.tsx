// @vitest-environment happy-dom
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MetricsCard } from '@/features/editor/rightPanel/components/MetricsCard'
import { KerningPairInspector } from '@/features/editor/rightPanel/kerning/KerningPairInspector'
import { KerningPairList } from '@/features/editor/rightPanel/kerning/KerningPairList'
import { KernPairView } from '@/features/featureWorkspace/KernPairView'
import { SidePanelElementContext } from '@/features/featureWorkspace/sidePanelElement'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures/defaults'
import {
  isSetInColumns,
  setSetInColumns,
} from '@/lib/preferences/writingDirection'
import { useStore } from '@/store'
import { renderWithProviders } from '../ui/renderWithProviders'
import { makeFont, makeGlyph } from './verticalTestFont'

// paper.js needs a canvas 2D context at import time; happy-dom has none.
vi.mock('paper/dist/paper-core', () => ({ default: {} }))
// It shows no rows where nothing has a size.
vi.mock('react-virtuoso', () => ({
  Virtuoso: ({
    totalCount,
    itemContent,
  }: {
    totalCount: number
    itemContent: (index: number) => ReactNode
  }) => Array.from({ length: totalCount }, (_, index) => itemContent(index)),
}))

vi.mock('@/features/common/openTypeFeatures/utils/shapingPreviewFont', () => ({
  getShapingPreviewFontBuffer: () => new Promise(() => {}),
}))

const store = () => useStore.getState()
const verticalOf = () => store().fontData!.glyphs.A.layers!.m.verticalMetrics
const onMetricsChange = vi.fn()

function Card({ glyphId = 'A', isReadOnly = false }) {
  const layer = useStore((state) => state.fontData!.glyphs[glyphId].layers!.m)
  return (
    <MetricsCard
      glyphId={glyphId}
      layer={layer}
      layerMetrics={layer.metrics}
      isReadOnly={isReadOnly}
      onMetricsChange={onMetricsChange}
    />
  )
}
function Kerning() {
  const fontData = useStore((state) => state.fontData!)
  return (
    <>
      <KerningPairInspector fontData={fontData} />
      <KerningPairList fontData={fontData} />
    </>
  )
}
const field = (name: string) =>
  screen.getByRole<HTMLInputElement>('spinbutton', { name })

beforeEach(() => {
  store().loadProjectState(
    'p',
    'P',
    makeFont([
      makeGlyph('A', [100, 0, 900, 700]),
      makeGlyph('comma', [50, -100, 350, 200], { character: '、' }),
      makeGlyph('comma.vert', [600, 500, 950, 800]),
    ])
  )
  store().setEditorTextState('A、', ['A', 'comma'], 2, 1)
  useStore.temporal.getState().clear()
})
afterEach(() => {
  setSetInColumns('p', false)
  onMetricsChange.mockClear()
})

it('edits the vertical metrics in a column only', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Card />)
  expect(screen.queryByRole('spinbutton', { name: '上邊距' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '直排' }))
  expect(field('上邊距').value).toBe('180')
  expect(field('下邊距').value).toBe('120')
  expect(field('字高').value).toBe('1000')

  await user.clear(field('上邊距'))
  await user.type(field('上邊距'), '200{Enter}')
  expect(verticalOf()).toEqual({ origin: 900 })
  expect(field('下邊距').value).toBe('100')
  expect(useStore.temporal.getState().pastStates).toHaveLength(1)

  await user.clear(field('字高'))
  await user.type(field('字高'), '1200{Escape}')
  await user.click(field('字高'))
  await user.tab()
  expect(verticalOf()).toEqual({ origin: 900 })
  await user.clear(field('字高'))
  await user.tab()
  expect(field('字高').value).toBe('1000')

  await user.click(screen.getByRole('button', { name: '上下置中' }))
  expect(verticalOf()).toEqual({ origin: 850 })
  expect(screen.getByRole('button', { name: '上下置中' })).toBeDisabled()
  expect(onMetricsChange).not.toHaveBeenCalled()
})

it('changes nothing where the glyph cannot be edited', () => {
  setSetInColumns('p', true)
  renderWithProviders(<Card isReadOnly />)
  expect(field('上邊距')).toBeDisabled()
  expect(screen.getByRole('button', { name: '上下置中' })).toBeDisabled()
})

it('offers the vertical form of the glyph', async () => {
  setSetInColumns('p', true)
  renderWithProviders(<Card glyphId="comma" />)
  await userEvent.click(screen.getByRole('button', { name: '改直排的字形' }))
  expect(store().editorGlyphIds).toEqual(['A', 'comma.vert'])
  expect(store().selectedGlyphId).toBe('comma.vert')
})

it('kerns the pair as the canvas sets it', async () => {
  const user = userEvent.setup()
  const { container } = renderWithProviders(<Kerning />)
  act(() => setSetInColumns('p', true))
  expect(screen.getByText(/^Kerning Pairs · 直排$/)).toBeInTheDocument()
  expect(
    screen.getByText(
      '「comma」在直排時會換成「comma.vert」，字距記在「comma.vert」上。'
    )
  ).toBeInTheDocument()
  const value = within(container).getAllByRole<HTMLInputElement>('textbox')[0]
  await user.clear(value)
  await user.type(value, '-40')
  await user.tab()
  const { kerningPairs, verticalKerningPairs } = store().fontData!
  expect(kerningPairs ?? []).toEqual([])
  expect(verticalKerningPairs).toMatchObject([
    {
      left: { kind: 'glyph', glyph: 'A' },
      right: { kind: 'glyph', glyph: 'comma.vert' },
      value: -40,
    },
  ])
  await user.click(
    screen.getAllByRole('button', { name: /刪除.*pair|刪除/i }).at(-1)!
  )
  expect(store().fontData!.verticalKerningPairs ?? []).toEqual([])
})

it('opens a vertical pair of the workspace in a column', async () => {
  const user = userEvent.setup()
  const [left, right] = ['A', 'comma'].map((glyph) => ({
    kind: 'glyph' as const,
    glyph,
  }))
  store().upsertKerningPair(left, right, 20, 'vertical')
  const panel = document.body.appendChild(document.createElement('div'))
  renderWithProviders(
    <SidePanelElementContext value={panel}>
      <KernPairView
        fontData={store().fontData!}
        state={createEmptyOpenTypeFeaturesState()}
        orientation="vertical"
        onOpenIrKern={vi.fn()}
        onOrientationChange={vi.fn()}
        onPreviewText={vi.fn()}
      />
    </SidePanelElementContext>
  )
  await user.click(screen.getAllByText('A')[0])
  await user.click(screen.getByRole('button', { name: /編輯器/ }))
  expect(isSetInColumns('p')).toBe(true)
  panel.remove()
})
