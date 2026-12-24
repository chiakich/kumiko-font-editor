// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const deleteKumikoProject = vi.hoisted(() => vi.fn())
vi.mock('@/lib/project/projectRepository', () => ({
  deleteKumikoProject,
  listProjectSummaries: () => Promise.resolve([]),
}))

import { useProjectList } from '@/features/home/hooks/useProjectList'
import { loadProofText, saveProofText } from '@/lib/preferences/proofText'

it('forgets the proof sentence with its project only', async () => {
  saveProofText('gone', '天地')
  saveProofText('kept', '玄黃')
  const { result } = renderHook(() => useProjectList())
  deleteKumikoProject.mockRejectedValueOnce(new Error('blocked'))
  await act(() => result.current.deleteProject('gone').catch(() => {}))
  expect(loadProofText('gone')).toBe('天地')
  await act(() => result.current.deleteProject('gone'))
  expect(loadProofText('gone')).toBe('')
  expect(loadProofText('kept')).toBe('玄黃')
})
