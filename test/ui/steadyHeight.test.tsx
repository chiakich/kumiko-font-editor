// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSteadyHeight } from '@/features/editor/leftPanel/hooks/useSteadyHeight'

let height = 0
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly tell: () => void) {}
      observe() {
        this.tell()
      }
      disconnect() {}
    }
  )
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
    () => height
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const minH = () =>
  document.querySelector<HTMLElement>('[data-parts]')!.style.minHeight
function Content({
  isBusy = false,
  isTypical = true,
}: {
  isBusy?: boolean
  isTypical?: boolean
}) {
  const { ref, minH } = useSteadyHeight(isBusy, isTypical)
  return <div ref={ref} data-parts style={{ minHeight: minH }} />
}

it('keeps the room of the last result while the next one is searched', () => {
  height = 380
  const { rerender } = render(<Content />)
  expect(minH()).toBe('')
  rerender(<Content isBusy />)
  expect(minH()).toBe('380px')
  // The spinner on its own is no result.
  height = 60
  rerender(<Content isBusy isTypical={false} />)
  expect(minH()).toBe('380px')
  // Neither is the long list below the parts.
  height = 700
  rerender(<Content isTypical={false} />)
  rerender(<Content isBusy />)
  expect(minH()).toBe('380px')
})
