import { describe, expect, it } from 'vitest'
import { hasPressure, readSample } from '@/lib/writing/samples'

const readAll = (pointerType: string, pressures: (number | undefined)[]) =>
  pressures.reduce<ReturnType<typeof readSample>[]>(
    (samples, pressure, index) => [
      ...samples,
      readSample(
        { x: index * 10, y: 0 },
        { pointerType, pressure, time: index * 8 },
        samples.at(-1)
      ),
    ],
    []
  )
const repeat = (value: number) => Array.from({ length: 20 }, () => value)

describe('pen samples', () => {
  it('knows a pen that tells its pressure', () => {
    // An Apple Pencil starts from nothing.
    expect(hasPressure(readAll('pen', [0, 0.03, 0.2, 0.3]))).toBe(true)
    expect(hasPressure(readAll('pen', [0.31]))).toBe(true)
  })

  it.each([
    ['mouse', 0.5],
    ['pen', 0],
    ['pen', 0.5],
    ['pen', 1],
    ['pen', 0.25],
  ])('is not taken in by a %s that always sends %s', (type, value) => {
    expect(hasPressure(readAll(type, [...repeat(value), undefined]))).toBe(
      false
    )
  })

  it('ignores how much of a finger lies on the glass', () => {
    expect(hasPressure(readAll('touch', [0.1, 0.3, 0.7]))).toBe(false)
  })

  it('takes a tablet that is called a mouse for a pen', () => {
    expect(hasPressure(readAll('mouse', [0.1, 0.3, 0.7]))).toBe(true)
  })

  it('keeps the last pressure when the pen is lifted', () => {
    expect(readAll('pen', [0.2, 0.4, undefined]).at(-1)!.pressure).toBe(0.4)
  })
})
