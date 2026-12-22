// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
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
