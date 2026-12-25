// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'
import { GitHubCommitModal } from '@/features/common/glyphInspector/components/GitHubCommitModal'
import { LintPanel } from '@/features/common/qualityCheck/components/LintPanel'
import type { QualityIssue } from '@/lib/qualityCheck/qualityLint'
import { renderWithProviders } from './renderWithProviders'

type Props = ComponentProps<typeof GitHubCommitModal>
const onCreateCommit = vi.fn()
const onOpenQualityCheck = vi.fn()
const show = (
  progress: Partial<Props['qualityProgress']>,
  blockingCount = 0
) => {
  const props = {
    isOpen: true,
    githubViewer: { login: 'mina', canPush: true },
    githubForkStatus: {
      sourceRepo: { fullName: 'a/font', defaultBranch: 'main' },
      targetRepo: { fullName: 'mina/font' },
    },
    changeDrafts: [],
    changeReceipt: {
      glyphLines: [],
      fontLines: [],
      totalCount: 1,
      conflictCount: 0,
    },
    voidedLineKeys: [],
    gitHubCommitMessage: '',
    gitHubBranchName: '',
    suggestedCommitMessage: '',
    canCommitToGitHub: true,
    onBlockingSyncConflictsChange: vi.fn(),
    onCreateCommit,
    onOpenQualityCheck,
    qualitySummary: { blockingCount, hasBlockingIssues: blockingCount > 0 },
    qualityProgress: {
      isPending: false,
      checkedCount: 0,
      glyphCount: 12,
      unreadCount: 0,
      ...progress,
    },
  } as unknown as Props
  renderWithProviders(
    <QueryClientProvider client={new QueryClient()}>
      <GitHubCommitModal {...props} />
    </QueryClientProvider>
  )
}
const button = (name: RegExp) => screen.getByRole('button', { name })

it('holds sending until the check is done, and says how far it is', () => {
  show({ isPending: true, checkedCount: 5 })
  expect(button(/正在檢查字形/)).toBeDisabled()
  expect(screen.getByText(/5 \/ 12/)).toBeInTheDocument()
  expect(screen.queryByText(/阻擋/)).toBeNull()
})

it('says what could not be checked, and lets it be sent', async () => {
  show({ unreadCount: 12 })
  expect(screen.getByText(/有 12 個字沒檢查到/)).toBeInTheDocument()
  await userEvent.click(button(/^送出/))
  expect(onCreateCommit).toHaveBeenCalled()
})

it('leads to what holds sending back', async () => {
  onCreateCommit.mockClear()
  show({}, 1)
  await userEvent.click(button(/修正品質問題/))
  expect(onOpenQualityCheck).toHaveBeenCalled()
  expect(onCreateCommit).not.toHaveBeenCalled()
})

it('lists what blocks before everything else', () => {
  const issue = (id: string, group: string, severity: string) =>
    ({
      id,
      group,
      severity,
      glyphLabel: id,
      text: { key: 'spike' },
    }) as QualityIssue
  const issues = [
    ...Array.from({ length: 120 }, (_, i) => issue(`w${i}`, 'A', 'warning')),
    issue('deep', 'A', 'blocking'),
    issue('other', 'B', 'blocking'),
  ]
  renderWithProviders(
    <LintPanel
      issues={issues}
      faultHabits={
        { isCounting: false, habits: [] } as unknown as ComponentProps<
          typeof LintPanel
        >['faultHabits']
      }
      dismissedGlyphIds={[]}
      glyphCount={1}
      unreadCount={0}
      onLocateIssue={() => {}}
    />
  )
  expect(screen.getAllByText(/^(w\d+|deep|other)$/)[0]).toHaveTextContent(
    'deep'
  )
})
