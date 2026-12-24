import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPace } from '@/features/editor/measure/pace'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const slowly =
  (answer: string, time = 5) =>
  () => {
    vi.advanceTimersByTime(time)
    return answer
  }

it('measures again only after a rest, and then the last frame too', () => {
  const requestUpdate = vi.fn()
  const pace = createPace(requestUpdate)
  expect(pace.run(slowly('a'))).toBe('a')
  vi.advanceTimersByTime(150)
  expect(pace.run(slowly('b'))).toBe('a')
  expect(pace.run(slowly('c'))).toBe('a')
  expect(requestUpdate).not.toHaveBeenCalled()
  vi.advanceTimersByTime(100)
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
  vi.advanceTimersByTime(249)
  expect(requestUpdate).not.toHaveBeenCalled()
})

it('does not rest long after a hiccup', () => {
  const pace = createPace(vi.fn())
  pace.run(slowly('a', 100))
  vi.advanceTimersByTime(299)
  expect(pace.run(slowly('b'))).toBe('a')
  vi.advanceTimersByTime(1)
  expect(pace.run(slowly('b'))).toBe('b')
})
