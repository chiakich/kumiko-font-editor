// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

const mocks = vi.hoisted(() => ({
  applied: [] as string[],
  saveError: null as Error | null,
}))
vi.mock('@/lib/github/sync', () => ({
  buildProjectSyncReport: async () => ({ conflicts: [] }),
  applyRemoteSnapshot: async () => {
    mocks.applied.push('apply')
    return { appliedCount: 1 }
  },
}))
vi.mock('@/lib/project/draftSaveWorkerClient', () => ({
  saveDraftSnapshotInWorker: async () => {
    if (mocks.saveError) {
      throw mocks.saveError
    }
    mocks.applied.push('save')
  },
  saveProjectUiStateInWorker: async () => {},
}))
vi.mock(
  '@/features/common/glyphInspector/utils/reloadProject',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    replaceOpenProject: (_: string, replace: () => Promise<unknown>) =>
      replace(),
  })
)

import { useGitHubSyncStatus } from '@/features/common/glyphInspector/hooks/useGitHubSyncStatus'
import { isGlobalShortcutBoundaryTarget } from '@/features/common/keyboardShortcutTargets'
import i18n from '@/i18n'
import { useStore } from '@/store'

const renderStatus = async () => {
  const client = new QueryClient()
  const { result } = renderHook(
    () => useGitHubSyncStatus({ projectId: 'p', enabled: true }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  )
  await waitFor(() => expect(result.current.report).not.toBeNull())
  return result
}

describe('applying remote changes with an unsaved draft', () => {
  beforeEach(() => {
    mocks.applied.length = 0
    mocks.saveError = null
    useStore.getState().closeProjectState()
    useStore.getState().loadProjectState('p', 'P', { glyphs: {} })
    useStore.getState().updateFontInfo({ fontInfo: { familyName: 'Mine' } })
  })

  it('saves the draft first', async () => {
    const status = await renderStatus()
    await act(() => status.current.applyRemote())
    expect(mocks.applied).toEqual(['save', 'apply'])
  })

  const expectRefusal = async (reason: string) => {
    const status = await renderStatus()
    await act(async () => {
      await expect(status.current.applyRemote()).rejects.toThrow(reason)
    })
    expect(mocks.applied).toEqual([])
  }

  it('refuses while a save conflict is open', async () => {
    useStore.getState().setSaveConflict('updated elsewhere')
    await expectRefusal('updated elsewhere')
  })

  it('refuses when the draft still cannot be saved', async () => {
    mocks.saveError = new Error('disk full')
    useStore.getState().setPersistenceStatus('error', 'disk full')
    await expectRefusal(i18n.t('projectControl.localSaveRefused'))
  })
})

it('keeps shortcuts away from the editor behind an alert dialog', () => {
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'alertdialog')
  expect(isGlobalShortcutBoundaryTarget(dialog)).toBe(true)
})
