import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TouchGesture } from '@/features/editor/tools/touchGesture'

const touch = (id: number, x: number, y: number) => ({ id, x, y })

describe('touch gesture', () => {
  const log: string[] = []
  const gesture = new TouchGesture({
    onPinch: (from, to) =>
      log.push(
        `pinch ${to.distance / from.distance} ${to.center.x - from.center.x}`
      ),
    onDragStart: ({ x }) => log.push(`start ${x}`),
    onDragMove: ({ x }) => log.push(`move ${x}`),
    onDragEnd: ({ x }) => log.push(`end ${x}`),
  })
  const take = () => log.splice(0)

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    gesture.reset()
    log.length = 0
    vi.useRealTimers()
  })

  it('turns a tap into a click in place, however the finger wobbles', () => {
    gesture.down(touch(1, 10, 10))
    gesture.move(touch(1, 13, 10))
    gesture.up(touch(1, 14, 10))
    expect(take()).toEqual(['start 10', 'end 10'])
    expect(gesture.isActive).toBe(false)
  })

  it('replays what was held back once a drag begins', () => {
    gesture.down(touch(1, 0, 0))
    gesture.move(touch(1, 5, 0))
    expect(take()).toEqual([])
    gesture.move(touch(1, 20, 0))
    expect(take()).toEqual(['start 0', 'move 5', 'move 20'])
    gesture.move(touch(1, 30, 0))
    gesture.up(touch(1, 30, 0))
    expect(take()).toEqual(['move 30', 'end 30'])
  })

  it('starts the tool for a finger that rests', () => {
    gesture.down(touch(1, 0, 0))
    vi.advanceTimersByTime(100)
    expect(take()).toEqual(['start 0'])
  })

  it('zooms and pans with two fingers without starting a tool', () => {
    gesture.down(touch(1, 0, 0))
    gesture.down(touch(2, 100, 0))
    vi.advanceTimersByTime(500)
    gesture.move(touch(2, 200, 0))
    expect(take()).toEqual(['pinch 2 50'])

    gesture.up(touch(1, 0, 0))
    gesture.move(touch(2, 300, 0))
    gesture.up(touch(2, 300, 0))
    expect(take()).toEqual([])

    gesture.down(touch(3, 1, 0))
    gesture.up(touch(3, 1, 0))
    expect(take()).toEqual(['start 1', 'end 1'])
  })

  it('does not click when the browser takes the touch over', () => {
    gesture.down(touch(1, 0, 0))
    gesture.cancel(touch(1, 0, 0))
    vi.advanceTimersByTime(500)
    expect(take()).toEqual([])
    expect(gesture.isActive).toBe(false)
  })

  it('ignores a second finger during a stroke', () => {
    gesture.down(touch(1, 0, 0))
    gesture.move(touch(1, 40, 0))
    gesture.down(touch(2, 100, 0))
    gesture.move(touch(2, 150, 0))
    gesture.up(touch(2, 150, 0))
    gesture.move(touch(1, 50, 0))
    gesture.up(touch(1, 50, 0))
    expect(take()).toEqual(['start 0', 'move 40', 'move 50', 'end 50'])
  })
})
