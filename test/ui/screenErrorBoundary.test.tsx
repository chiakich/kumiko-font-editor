// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const flush = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useFlushCurrentDraft', () => ({
  flushCurrentDraft: flush,
}))

import { ScreenErrorBoundary } from '@/features/common/screenError/ScreenErrorBoundary'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

beforeEach(() => {
  flush.mockReset().mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ hasSaveConflict: false })
})

function BrokenScreen(): never {
  throw new Error('chunk is gone')
}
const renderBroken = () => {
  const reload = vi
    .spyOn(window.location, 'reload')
    .mockImplementation(() => {})
  renderWithProviders(
    <ScreenErrorBoundary screen="editor">
      <BrokenScreen />
    </ScreenErrorBoundary>
  )
  return { reload }
}

it('saves and reloads when a screen cannot be shown', async () => {
  const { reload } = renderBroken()
  expect(screen.getByRole('alert').textContent).toContain('chunk is gone')
  await userEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(reload).toHaveBeenCalled())
  expect(flush).toHaveBeenCalledTimes(1)
})

it('does not reload when saving fails', async () => {
  flush.mockRejectedValueOnce(new Error('worker is gone'))
  const { reload } = renderBroken()
  await userEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('沒有存成功')).toBeVisible()
  expect(reload).not.toHaveBeenCalled()

  await userEvent.click(screen.getByRole('button', { name: '再試一次' }))
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
})

it('lets the user give up on saving', async () => {
  flush.mockRejectedValue(new Error('worker is gone'))
  const { reload } = renderBroken()
  await userEvent.click(screen.getByRole('button'))
  await userEvent.click(
    await screen.findByRole('button', { name: '不儲存，直接重新整理' })
  )
  expect(reload).toHaveBeenCalledTimes(1)
  expect(flush).toHaveBeenCalledTimes(1)
})

it('starts over on the next screen', async () => {
  function Screens() {
    const [name, setName] = useState('editor')
    return (
      <>
        <button onClick={() => setName('overview')}>switch</button>
        <ScreenErrorBoundary screen={name}>
          {name === 'editor' ? <BrokenScreen /> : <p>overview</p>}
        </ScreenErrorBoundary>
      </>
    )
  }
  renderWithProviders(<Screens />)
  expect(screen.getByRole('alert')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'switch' }))
  expect(screen.getByText('overview')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('asks before it saves over the version of another window', async () => {
  useStore.getState().setSaveConflict('conflict')
  const { reload } = renderBroken()
  await userEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('沒有存成功')).toBeVisible()
  expect(flush).not.toHaveBeenCalled()

  await userEvent.click(screen.getByRole('button', { name: '再試一次' }))
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  expect(flush.mock.calls[0]![0]).toMatchObject({ overwriteConflict: true })
})
