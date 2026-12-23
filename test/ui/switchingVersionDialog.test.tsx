// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'
import { GitHubCommitModal } from '@/features/common/glyphInspector/components/GitHubCommitModal'
import { renderWithProviders } from './renderWithProviders'

const props = {
  isOpen: false,
  onClose: vi.fn(),
  isSwitchingGitBranch: false,
  changeDrafts: [],
  changeReceipt: {
    glyphLines: [],
    fontLines: [],
    totalCount: 0,
    conflictCount: 0,
  },
  voidedLineKeys: [],
  gitHubCommitMessage: '',
  gitHubBranchName: '',
} as unknown as ComponentProps<typeof GitHubCommitModal>

it('blocks the page while a version is switched, with the modal closed', async () => {
  let setSwitching: (isSwitching: boolean) => void
  const Host = () => {
    const [isSwitching, setState] = useState(false)
    setSwitching = setState
    return <GitHubCommitModal {...props} isSwitchingGitBranch={isSwitching} />
  }
  renderWithProviders(<Host />)
  expect(screen.queryByRole('alertdialog')).toBeNull()

  act(() => setSwitching(true))
  await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy())

  act(() => setSwitching(false))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
})
