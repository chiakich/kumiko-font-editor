// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createPortal } from 'react-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { closeOnEscape } from '@/features/editor/windows/opener'

afterEach(cleanup)

it('leaves Escape to a menu that is opened from a window', () => {
  const close = vi.fn()
  render(
    <section onKeyDown={closeOnEscape('parts', close)}>
      <button>inside</button>
      {createPortal(<button>menu</button>, document.body)}
    </section>
  )
  fireEvent.keyDown(screen.getByText('menu'), { key: 'Escape' })
  expect(close).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByText('inside'), { key: 'a' })
  expect(close).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByText('inside'), { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
})
