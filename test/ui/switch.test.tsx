// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { Switch } from '@/components/ui/switch'
import { renderWithProviders } from './renderWithProviders'

afterEach(cleanup)

it.each([
  [undefined, false],
  ['dialog', true],
])(
  'keeps the focus after a click only in a dialog (%s)',
  async (role, kept) => {
    renderWithProviders(
      <div role={role}>
        <Switch aria-label="setting" />
      </div>
    )
    const input = screen.getByRole('checkbox')
    await userEvent.setup().click(input)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(document.activeElement === input).toBe(kept)
  }
)
