// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { FontAxis } from '@/domain'
import { AxisLocationFields } from '@/features/common/projectControl/fontSettings/components/AxisLocationFields'
import { renderWithProviders } from './renderWithProviders'

const weight: FontAxis = {
  name: 'Weight',
  label: 'Weight',
  tag: 'wght',
  minValue: 300,
  defaultValue: 300,
  maxValue: 700,
  mapping: [
    [300, 60],
    [500, 100],
    [700, 180],
  ],
}

it.each([
  [{}, '60 = wght 300', false],
  [{ Weight: 100 }, '100 = wght 500', false],
  [{ Weight: 300 }, '300 = wght 820', true],
])('shows the position %o as %s', (location, text, isOutside) => {
  renderWithProviders(
    <AxisLocationFields
      axes={[weight]}
      location={location}
      onChange={() => {}}
    />
  )
  expect(screen.getByText(text)).toBeTruthy()
  expect(Boolean(screen.queryByText(/60–180/))).toBe(isOutside)
})
