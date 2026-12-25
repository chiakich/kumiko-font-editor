// @vitest-environment happy-dom
import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderWithProviders } from './renderWithProviders'
import { SaveStatus } from '@/features/common/projectControl/SaveStatus'
import { useStore } from '@/store'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

const store = () => useStore.getState()

beforeEach(() => {
  store().loadProjectState('save-status', 'Save status', {
    glyphOrder: [],
    glyphs: {},
  })
  renderWithProviders(<SaveStatus />)
})
afterEach(() => act(() => store().closeProjectState()))

it('does not call looking around unsaved work', () => {
  act(() => store().setSelectedGlyphId('A'))
  expect(screen.queryByText('已儲存')).not.toBeNull()
  act(() => store().setPersistenceStatus('saving'))
  expect(screen.queryByText('已儲存')).not.toBeNull()
  act(() => store().updateFontInfo({ fontInfo: {} }))
  expect(screen.queryByText('等待儲存')).not.toBeNull()
})

it('goes on telling that a save failed while one looks around', () => {
  act(() => {
    store().updateFontInfo({ fontInfo: {} })
    store().setPersistenceStatus('error', 'disk is full')
  })
  act(() => store().setSelectedGlyphId('A'))
  expect(screen.queryByText('沒存成，重試')).not.toBeNull()
})
