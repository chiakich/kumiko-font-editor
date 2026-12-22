// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { FeatureNav } from '@/features/featureWorkspace/FeatureNav'
import type { WorkspaceFeatureRow } from '@/features/featureWorkspace/workspaceFeatureModel'
import { renderWithProviders } from './renderWithProviders'

const makeRow = (
  tag: string,
  row: Partial<WorkspaceFeatureRow> = {}
): WorkspaceFeatureRow => ({
  tag,
  featureId: tag,
  enabled: true,
  isProjectKerning: false,
  ruleCount: 3,
  diagnosticsCount: 0,
  ...row,
})

const renderNav = () => {
  const actions = {
    onAddFeature: vi.fn(),
    onBack: vi.fn(),
    onOpenRow: vi.fn(),
    onViewChange: vi.fn(),
  }
  renderWithProviders(
    <FeatureNav
      classCount={0}
      projectTitle="P"
      rows={[makeRow('tnum'), makeRow('ss01', { enabled: false })]}
      selectedTag="tnum"
      view={{ kind: 'feature', featureId: 'tnum' }}
      {...actions}
    />
  )
  return actions
}

it('finds features by name or tag and marks the ones left out', async () => {
  const user = userEvent.setup()
  const { onOpenRow } = renderNav()
  expect(screen.getByText('不匯出')).toBeInTheDocument()

  await user.type(screen.getByRole('searchbox'), '等寬')
  expect(screen.queryByText('ss01')).not.toBeInTheDocument()
  await user.click(screen.getByText('等寬數字'))
  expect(onOpenRow).toHaveBeenCalledWith(
    expect.objectContaining({ tag: 'tnum' })
  )
})

it('offers features the font does not have, and any other tag', async () => {
  const user = userEvent.setup()
  const { onAddFeature } = renderNav()
  const select = screen.getByRole('combobox')
  const offered = [...select.querySelectorAll('option')].map(
    (option) => option.value
  )
  expect(offered).toEqual(expect.arrayContaining(['liga', 'ss02', 'cv01']))
  expect(offered).not.toContain('tnum')
  expect(offered).not.toContain('ss01')

  await user.selectOptions(select, 'liga')
  expect(onAddFeature).toHaveBeenLastCalledWith('liga')
  await user.selectOptions(select, 'custom')
  await user.keyboard('TEST{Enter}')
  expect(onAddFeature).toHaveBeenLastCalledWith('TEST')
})
