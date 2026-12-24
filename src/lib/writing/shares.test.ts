import { describe, expect, it } from 'vitest'
import { listShares } from '@/lib/writing/shares'
import { drawByHand, HANDS } from '@/lib/writing/testHands'

const line = drawByHand(HANDS['橫']!, { shake: 0 })
const last = line.at(-1)!
const REST = Array.from({ length: 20 }, (_, index) => ({
  ...last,
  time: last.time + index * 8,
}))
const middleOf = (shares: number[]) => shares[Math.floor(shares.length / 2)]!

describe('how wide a written stroke is', () => {
  it('comes near its weight at the pressure that people write with', () => {
    const at = (pressure: number) =>
      listShares([{ ...last, pressure }], 'pen', 70)[0]!
    expect(at(0.25)).toBeGreaterThan(0.93)
    expect(at(0.25)).toBeLessThan(1)
    expect(at(0.45)).toBeGreaterThan(1)
    expect(at(0.45)).toBeLessThan(1.11)
    expect(at(1)).toBeLessThan(1.2)
    expect(at(0.05)).toBeLessThan(0.4)
  })

  it('ends in a point after a flick', () => {
    const shares = listShares(line, 'simulated', 70)
    expect(shares.at(-1)).toBeLessThan(0.15)
    expect(middleOf(shares)).toBeGreaterThan(0.85)
  })

  it('ends as wide as it was when the hand stops first', () => {
    const shares = listShares([...line, ...REST], 'simulated', 70)
    expect(shares.at(-1)).toBeGreaterThan(0.95)
  })

  it('gets thinner where the hand is faster', () => {
    let time = 0
    const samples = line.map((sample, index) => {
      time += index < line.length / 2 ? 8 : 3
      return { ...sample, time }
    })
    const shares = listShares(samples, 'simulated', 70)
    const [slow, fast] = [0.35, 0.65].map(
      (share) => shares[Math.round(share * shares.length)]!
    )
    expect(fast).toBeLessThan(slow! - 0.1)
  })

  it('leaves alone what was drawn a while ago', () => {
    const before = listShares(line.slice(0, 80), 'simulated', 70)
    const after = listShares(line, 'simulated', 70)
    before
      .slice(0, 40)
      .forEach((share, index) => expect(after[index]).toBeCloseTo(share, 1))
  })

  it('works without the time of the samples', () => {
    const shares = listShares(
      line.map((sample) => ({ ...sample, time: 0 })),
      'simulated',
      70
    )
    expect(shares.every(Number.isFinite)).toBe(true)
  })
})
