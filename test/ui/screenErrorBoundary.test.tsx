// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

const flush = vi.fn(async () => {})
vi.mock('@/hooks/useFlushCurrentDraft', () => ({
  useFlushCurrentDraft: () => flush,
}))

import { ScreenErrorBoundary } from '@/features/common/screenError/ScreenErrorBoundary'
import { renderWithProviders } from './renderWithProviders'

afterEach(() => vi.restoreAllMocks())

function BrokenScreen(): never {
  throw new Error('chunk is gone')
}

it('offers to save and reload when a screen cannot be shown', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const reload = vi
    .spyOn(window.location, 'reload')
    .mockImplementation(() => {})
  renderWithProviders(
    <ScreenErrorBoundary>
      <BrokenScreen />
    </ScreenErrorBoundary>
  )
  expect(screen.getByRole('alert').textContent).toContain('chunk is gone')
  await userEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(reload).toHaveBeenCalled())
  expect(flush).toHaveBeenCalledTimes(1)
})
