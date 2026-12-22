// @vitest-environment happy-dom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ExportErrorModal } from '@/features/common/fontExport/ExportErrorModal'
import { createFontExportErrorReport } from '@/features/common/fontExport/exportErrorReport'
import { ExportFontModal } from '@/features/common/fontExport/ExportFontModal'
import { renderWithProviders } from './renderWithProviders'

it('says why nothing can be exported before a format is chosen', async () => {
  renderWithProviders(
    <ExportFontModal
      isOpen
      canExport={false}
      isExporting={false}
      loadingText=""
      openTypeWarnings={[
        {
          id: 'errors',
          code: 'validation-errors',
          severity: 'error',
          title: '',
          message: '',
          details: ['liga uses the missing glyph f_i'],
        },
        {
          id: 'unsupported',
          code: 'unsupported-lookups',
          severity: 'warning',
          title: '',
          message: '',
          details: ['GSUB lookup 0'],
        },
      ]}
      onClose={vi.fn()}
      onExport={vi.fn()}
    />
  )
  expect(
    await screen.findByText('liga uses the missing glyph f_i')
  ).toBeTruthy()
  expect(screen.queryByText('GSUB lookup 0')).toBeNull()
})

it('leaves the features out of font files while they have errors', async () => {
  const onExport = vi.fn()
  renderWithProviders(
    <ExportFontModal
      isOpen
      canExport
      isExporting={false}
      loadingText=""
      openTypeWarnings={[
        {
          id: 'errors',
          code: 'validation-errors',
          severity: 'error',
          title: '',
          message: '',
        },
      ]}
      onClose={vi.fn()}
      onExport={onExport}
    />
  )
  // The UFO is only a suggestion until something else is chosen.
  fireEvent.click(await screen.findByRole('button', { name: '匯出' }))
  expect(onExport.mock.lastCall![0]).toEqual(['zip'])
  expect(onExport.mock.lastCall![1].withoutFeatures).toBe(false)

  fireEvent.click(screen.getByRole('tab', { name: '字型檔' }))
  fireEvent.click(await screen.findByText('OTF'))
  fireEvent.click(screen.getByRole('button', { name: '匯出（字型不含特性）' }))
  expect(onExport.mock.lastCall![0]).toEqual(['otf'])
  expect(onExport.mock.lastCall![1].withoutFeatures).toBe(true)

  fireEvent.click(screen.getByRole('tab', { name: '工作檔' }))
  fireEvent.click(await screen.findByText('UFO (ZIP)'))
  fireEvent.click(screen.getByRole('button', { name: '匯出（字型不含特性）' }))
  expect(onExport.mock.lastCall![0]).toEqual(['otf', 'zip'])
})

it('offers a font without features only when the features failed', async () => {
  const onRetry = vi.fn()
  const failed = Object.assign(new Error('bad'), { rawCompilerOutput: 'fea' })
  const show = (...args: Parameters<typeof createFontExportErrorReport>) =>
    renderWithProviders(
      <ExportErrorModal
        report={createFontExportErrorReport(...args)}
        onClose={vi.fn()}
        onRetryWithoutFeatures={onRetry}
      />
    )
  const name = '匯出（字型不含特性）'

  const first = show(failed, ['otf'])
  fireEvent.click(await screen.findByRole('button', { name }))
  expect(onRetry).toHaveBeenCalledOnce()
  first.unmount()

  for (const args of [
    [failed, ['otf'], { withoutFeatures: true }],
    [new Error('no masters'), ['variable-otf']],
  ] as Parameters<typeof show>[]) {
    const { unmount } = show(...args)
    await screen.findByText('匯出失敗')
    expect(screen.queryByRole('button', { name })).toBeNull()
    unmount()
  }
})
