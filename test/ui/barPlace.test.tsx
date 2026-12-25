// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useBarPlace } from '@/features/editor/windows/freeArea'
import {
  followPartsNeed,
  leaveEditor,
} from '@/features/editor/windows/windowStore'

afterEach(() => {
  cleanup()
  leaveEditor()
  vi.unstubAllGlobals()
})

const measure = (width: number, bar: number, dock: number) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width >= Number(/([\d.]+)rem/.exec(query)![1]) * 16,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  const read = (text: string, whole: number): number =>
    new Function(
      'max',
      'min',
      'calc',
      'translateX',
      `return ${text
        .replace(/var\([^)]*\)/g, String(dock))
        .replace(/([\d.]+)vw/g, (_, share) => String((share * width) / 100))
        .replace(/([\d.]+)%/g, (_, share) => String((share * whole) / 100))
        .replaceAll('px', '')}`
    )(Math.max, Math.min, Number, Number)
  const { left, transform, maxW } = renderHook(useBarPlace).result.current
  const size = Math.min(bar, read(maxW, width))
  const start = read(left, width) + read(transform, size)
  return [start, start + size]
}

it('keeps a wide bar beside the windows', () => {
  followPartsNeed('missing', 'missing')
  const [start, end] = measure(1024, 480, 200)
  expect(start).toBe(312)
  expect(end).toBe(792)
  expect(measure(1440, 480, 200)).toEqual([480, 960])
  // Beside the proof in the dock.
  expect(measure(1024, 480, 340)[0]).toBe(364)
  const narrow = measure(1024, 900, 200)
  expect(narrow).toEqual([312, 1016])
  expect(measure(390, 700, 0)).toEqual([4, 386])
})
