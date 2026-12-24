import { describe, expect, it } from 'vitest'
import { makePath, on } from '@/lib/curves/testOutlines'
import { makeGapFinder } from '@/lib/spacing/gapSnap'

const box = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  isHole = false
) => {
  const nodes = [on(x1, y1), on(x2, y1), on(x2, y2), on(x1, y2)]
  return makePath(isHole ? nodes.reverse() : nodes)
}
const STILL = { x: 0, y: 0 }
const FAR_LEFT = { x: -500, y: 0 }

describe('gaps beside a dragged stroke', () => {
  const low = box(0, 0, 900, 60)
  const high = box(0, 600, 900, 660)

  it('finds the place between two strokes', () => {
    const finder = makeGapFinder([box(100, 200, 800, 260)], [low, high])
    expect(finder.listSnaps('y', STILL)).toEqual([100])
    expect(finder.listMarks('y', STILL, STILL)).toEqual([])
    expect(finder.listMarks('y', { x: 0, y: 100 }, FAR_LEFT)).toEqual([
      expect.objectContaining({ axis: 'y', from: 60, to: 300, size: 240 }),
      expect.objectContaining({ axis: 'y', from: 360, to: 600, size: 240 }),
    ])
  })

  it('repeats the gap next to it', () => {
    const finder = makeGapFinder(
      [box(100, 400, 800, 460)],
      [low, box(0, 160, 900, 220)]
    )
    expect(finder.listSnaps('y', STILL)).toEqual([-80])
    expect(
      finder.listMarks('y', { x: 0, y: -80 }, STILL).map(({ size }) => size)
    ).toEqual([100, 100])
  })

  it('works sideways', () => {
    const finder = makeGapFinder(
      [box(100, 0, 160, 800)],
      [box(0, 0, 60, 800), box(500, 0, 560, 800)]
    )
    expect(finder.listSnaps('x', STILL)).toEqual([150])
    expect(finder.listSnaps('y', STILL)).toEqual([])
  })

  it('looks past an upright that runs through all of them', () => {
    const finder = makeGapFinder(
      [box(100, 200, 800, 260)],
      [box(420, 0, 480, 700), low, high]
    )
    expect(finder.listSnaps('y', STILL)).toEqual([100])
  })

  it('takes the white inside of a frame', () => {
    const frame = [box(0, 0, 900, 800), box(60, 60, 840, 740, true)]
    const finder = makeGapFinder([box(60, 200, 840, 260)], frame)
    expect(finder.listSnaps('y', STILL)).toEqual([170])
  })

  it('goes by the strokes that it is over now', () => {
    const finder = makeGapFinder(
      [box(0, 200, 300, 260)],
      [low, box(0, 400, 300, 460), box(500, 600, 900, 660)]
    )
    expect(finder.listSnaps('y', STILL)).toEqual([0])
    expect(finder.listSnaps('y', { x: 550, y: 0 })).toEqual([100])
  })

  it('has nothing to say over ink', () => {
    const finder = makeGapFinder([box(100, 200, 800, 260)], [low, high])
    expect(finder.listSnaps('y', { x: 0, y: -160 })).toEqual([])
  })
})
