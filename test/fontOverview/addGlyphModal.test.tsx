// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AddGlyphModal } from '@/features/fontOverview/components/AddGlyphModal'
import { renderWithProviders } from '../ui/renderWithProviders'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.stubGlobal('fetch', () => new Promise(() => {}))
// happy-dom has no layout, and only what is seen can take the focus.
Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
  configurable: true,
  get(this: HTMLElement) {
    return this.parentElement
  },
})
vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
  new DOMRect(0, 0, 10, 10),
] as never)

afterEach(cleanup)

const modal = (isOpen: boolean) => (
  <AddGlyphModal
    inputValue=""
    isOpen={isOpen}
    onClose={() => {}}
    onInputChange={() => {}}
    onSubmitManualInput={() => {}}
    onSubmitGlyphNames={() => {}}
  />
)
const settle = () => act(() => new Promise((done) => setTimeout(done, 100)))

it('takes the focus in either tab when it opens', async () => {
  const errors = vi.spyOn(console, 'error')
  const thrown = vi.fn()
  process.on('uncaughtException', thrown)
  const view = renderWithProviders(modal(true))
  await settle()
  expect(document.activeElement).toBe(
    screen.getByRole('tab', { name: '字集匯入' })
  )

  fireEvent.click(screen.getByRole('tab', { name: '手動輸入' }))
  view.unmount()
  await settle()
  process.off('uncaughtException', thrown)
  expect(thrown).not.toHaveBeenCalled()
  expect(errors).not.toHaveBeenCalled()
})
