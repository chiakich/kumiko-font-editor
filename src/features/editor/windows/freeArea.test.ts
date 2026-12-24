import { afterEach, describe, expect, it, vi } from 'vitest'
import { proofOpened } from '@/features/editor/proof/proofOpened'
import { getFitBox, getFitInsets } from '@/features/editor/windows/freeArea'
import {
  foldDetails,
  followPartsNeed,
  leaveEditor,
} from '@/features/editor/windows/windowStore'

const CHARACTER = { width: 1160, height: 1220 }
const PARTS_END = 304
const PROOF_END = 356

const place = (width: number, height: number, content = CHARACTER) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width >= Number(/([\d.]+)rem/.exec(query)![1]) * 16,
  }))
  const size = { width, height }
  const { top, right, bottom, left } = getFitInsets(size, content)
  const zoom = Math.min(
    (width - left - right) / content.width,
    (height - top - bottom) / content.height
  )
  // Without the margins of the preview.
  return {
    shift: (left - right) / 2,
    start: left + 80 * zoom,
    end: width - right - 80 * zoom,
  }
}
const open = (need: 'missing' | 'complete') => {
  leaveEditor()
  followPartsNeed(need, need)
}

afterEach(() => {
  leaveEditor()
  proofOpened.set(false)
  vi.unstubAllGlobals()
})

describe('the place of a character that is opened', () => {
  it('is below the bar of the selection on a phone', () => {
    const [barTop, barHeight] = [56, 52]
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    for (const [width, height] of [
      [360, 640],
      [390, 844],
    ]) {
      vi.stubGlobal('window', { innerWidth: width, innerHeight: height })
      for (const need of ['missing', 'complete'] as const) {
        open(need)
        const box = getFitBox()
        // Without the margins of the preview.
        const top = box.top + box.height * (0.11 / 1.22)
        expect(top).toBeGreaterThanOrEqual(barTop + barHeight)
      }
    }
  })

  it.each([
    [1280, 800],
    [1440, 900],
    [1440, 560],
    [1920, 1080],
  ])('is the middle of %i × %i, clear of all windows', (width, height) => {
    for (const isProofOpen of [false, true]) {
      proofOpened.set(isProofOpen)
      for (const need of ['missing', 'complete'] as const) {
        open(need)
        const { shift, start, end } = place(width, height)
        expect(shift).toBeCloseTo(0)
        expect(start).toBeGreaterThan(PROOF_END)
        expect(end).toBeLessThan(width - PARTS_END)
      }
    }
  })

  it.each([
    [1024, 768, 60],
    [1100, 760, 20],
  ])('is near the middle of %i × %i for all', (width, height, most) => {
    open('missing')
    const missing = place(width, height)
    open('complete')
    const complete = place(width, height)
    expect(complete).toEqual(missing)
    expect(missing.start).toBeGreaterThan(PARTS_END)
    expect(missing.shift).toBeLessThan(most)
    proofOpened.set(true)
    expect(place(width, height).start).toBeGreaterThan(PROOF_END)
  })

  it('leaves room only for what is there where not all of it fits', () => {
    place(1100, 760)
    foldDetails(false)
    open('complete')
    const complete = place(1100, 760)
    expect(complete.shift).toBeGreaterThan(-20)
    expect(complete.end).toBeLessThan(1100 - PARTS_END)
    open('missing')
    const missing = place(1100, 760)
    expect(missing.start).toBeGreaterThan(PARTS_END)
    expect(missing.end).toBeLessThan(1100 - PARTS_END)
    foldDetails(true)
  })
})
