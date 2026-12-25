// @vitest-environment happy-dom
import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import type { FontData } from '@/domain'
import { BrushOptions } from '@/features/editor/canvas/workspace/components/BrushOptions'
import { StrokeOptions } from '@/features/editor/strokes/StrokeOptions'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const chosen = () =>
  screen
    .getAllByRole('button', { pressed: true })
    .map((button) => button.getAttribute('aria-label'))
    .filter(Boolean)
const learn = (fontEnd: 'flat' | 'round') =>
  act(() => useStrokeState.setState({ fontEnd }))

beforeEach(() => {
  localStorage.clear()
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        layerOrder: ['L'],
        layers: { L: { id: 'L', name: 'L', paths: [], metrics: {} } },
      },
    },
  } as unknown as FontData)
})
afterEach(() => {
  cleanup()
  useStrokeState.setState(useStrokeState.getInitialState(), true)
  useStore.getState().closeProjectState()
})

it('shows the ends of the font for the next stroke, until others are chosen', async () => {
  useStrokeState.setState({ penMode: 'stroke' })
  renderWithProviders(
    <StrokeOptions
      canEdit
      glyph={useStore.getState().fontData!.glyphs.A!}
      toolId="stroke"
      onSelectTool={() => {}}
      onUndo={() => {}}
      onRedo={() => {}}
    />
  )
  expect(chosen()).toEqual(['平切'])
  learn('round')
  expect(chosen()).toEqual(['圓頭'])
  await userEvent.click(screen.getByRole('button', { name: '平切' }))
  expect(chosen()).toEqual(['平切'])
})

it('shows the ends of the font for the brush, until others are chosen', async () => {
  renderWithProviders(
    <BrushOptions glyphId="A" onUndo={() => {}} onRedo={() => {}} />
  )
  expect(chosen()).toEqual(['圓頭'])
  learn('flat')
  expect(chosen()).toEqual(['平切'])
  await userEvent.click(screen.getByRole('button', { name: '圓頭' }))
  expect(chosen()).toEqual(['圓頭'])
})
