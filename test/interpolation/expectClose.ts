import { expect } from 'vitest'

// Numbers to 1e-9, relative above 1. Everything else has to be the same.
export const expectClose = (actual: unknown, expected: unknown) => {
  if (typeof expected === 'number') {
    expect(typeof actual).toBe('number')
    const allowed = 1e-9 * Math.max(1, Math.abs(expected))
    expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(allowed)
  } else if (typeof expected === 'object' && expected !== null) {
    expect(Array.isArray(actual)).toBe(Array.isArray(expected))
    expect(Object.keys(actual as object)).toEqual(Object.keys(expected))
    for (const [key, value] of Object.entries(expected)) {
      expectClose((actual as Record<string, unknown>)[key], value)
    }
  } else {
    expect(actual).toBe(expected)
  }
}
