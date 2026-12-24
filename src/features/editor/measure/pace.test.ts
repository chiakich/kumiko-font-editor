import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPace } from '@/features/editor/measure/pace'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const slowly = (answer: string) => () => {
  vi.advanceTimersByTime(10)
  return answer
}

it('measures again only after a rest, and then the last frame too', () => {
  const requestUpdate = vi.fn()
  const pace = createPace(requestUpdate)
  expect(pace.run(slowly('a'))).toBe('a')
  vi.advanceTimersByTime(300)
  expect(pace.run(slowly('b'))).toBe('a')
  expect(pace.run(slowly('c'))).toBe('a')
  expect(requestUpdate).not.toHaveBeenCalled()
  vi.advanceTimersByTime(200)
  expect(requestUpdate).toHaveBeenCalledTimes(1)
  expect(pace.run(slowly('c'))).toBe('c')
})

it('forgets the drag that has ended', () => {
  const requestUpdate = vi.fn()
  const pace = createPace(requestUpdate)
  pace.run(slowly('a'))
  pace.run(slowly('b'))
  pace.end()
  expect(pace.run(slowly('c'))).toBe('c')
  vi.advanceTimersByTime(499)
  expect(requestUpdate).not.toHaveBeenCalled()
})
