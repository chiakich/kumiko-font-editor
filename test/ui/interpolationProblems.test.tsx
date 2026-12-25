// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { InterpolationDiagnosticsCard } from '@/features/editor/rightPanel/components/InterpolationDiagnosticsCard'
import type { InterpolationModelError } from '@/font/glyphInterpolation'
import { renderWithProviders } from './renderWithProviders'

afterEach(cleanup)

const glyph = { id: 'A', name: 'A', layers: {} } as unknown as GlyphData

const errors: Array<[InterpolationModelError, string]> = [
  [
    {
      kind: 'no-source-at-place',
      message: 'raw',
      wanted: 'ital 1',
      used: 'ital 0',
    },
    'ital 1 沒有主板',
  ],
  [{ kind: 'bad-master-set', message: 'raw' }, '請檢查主板的位置'],
  [{ kind: 'values-do-not-match', message: 'raw' }, '主板的結構不同'],
  [{ message: 'The axis wght is wrong' }, 'The axis wght is wrong'],
]

it.each(errors)('tells what to do about %o', (error, text) => {
  renderWithProviders(
    <InterpolationDiagnosticsCard
      glyph={glyph}
      diagnostics={{
        issues: [],
        modelErrors: [error],
        canInterpolate: true,
        isFallback: false,
        baseLayerName: null,
      }}
    />
  )
  expect(screen.getByRole('listitem')).toHaveTextContent(text)
  expect(screen.queryByText('raw')).toBeNull()
})
