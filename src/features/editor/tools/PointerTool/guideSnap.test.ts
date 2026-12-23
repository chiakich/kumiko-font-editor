import { describe, expect, it } from 'vitest'
import { getDistanceToGuideline } from '@/domain'
import { snapToGuides } from '@/features/editor/tools/PointerTool/guideSnap'

const horizontal = { x: 0, y: 380, angle: 0 }
const vertical = { x: 500, y: 0, angle: 90 }
const slanted = { x: 100, y: 0, angle: 80 }
const tolerance = 8

const snap = (
  point: { x: number; y: number },
  guides: Array<{ x: number; y: number; angle: number }>,
  rest = {}
) => snapToGuides({ points: [point], guides, tolerance, ...rest })
const after = (
  point: { x: number; y: number },
  move: { x: number; y: number } | null
) => ({ x: point.x + move!.x, y: point.y + move!.y })

describe('snapToGuides', () => {
  it('moves onto a straight guide and shows all of it', () => {
    const move = snap({ x: 200, y: 374 }, [horizontal, vertical])!
    expect(move.x).toBeCloseTo(0)
    expect(move.y).toBe(6)
    expect(move.lines).toHaveLength(1)
    expect(move.lines[0]).toMatchObject({ y1: 380, y2: 380 })
    expect(move.lines[0].x1).toBeLessThan(-1000)
    expect(move.lines[0].x2).toBeGreaterThan(2000)
  })

  it('leaves points alone that are too far from any guide', () => {
    expect(snap({ x: 200, y: 371 }, [horizontal, vertical])).toBeNull()
    expect(snap({ x: 200, y: 371 }, [])).toBeNull()
  })

  it('takes the shortest way onto an angled guide', () => {
    const start = { x: 175, y: 400 }
    const distance = getDistanceToGuideline(start, slanted)
    expect(Math.abs(distance)).toBeLessThan(tolerance)
    const move = snap(start, [slanted])!
    expect(Math.hypot(move.x, move.y)).toBeCloseTo(Math.abs(distance))
    expect(getDistanceToGuideline(after(start, move), slanted)).toBeCloseTo(0)
  })

  it('reaches the crossing of two guides', () => {
    const start = { x: 170, y: 375 }
    const move = snap(start, [horizontal, slanted])!
    const end = after(start, move)
    expect(end.y).toBeCloseTo(380)
    expect(getDistanceToGuideline(end, slanted)).toBeCloseTo(0)
    expect(move.lines).toHaveLength(2)
  })

  it('takes the nearer of two parallel guides, for any of the points', () => {
    const move = snapToGuides({
      points: [
        { x: 0, y: 100 },
        { x: 0, y: 377 },
      ],
      guides: [{ x: 0, y: 106, angle: 180 }, horizontal],
      tolerance,
    })!
    expect(move.y).toBe(3)
    expect(move.lines).toHaveLength(1)
  })

  it('keeps an axis that is locked', () => {
    const start = { x: 172, y: 400 }
    const move = snap(start, [horizontal, slanted], { lockedAxis: 'y' })!
    expect(move.y).toBeCloseTo(0)
    expect(getDistanceToGuideline(after(start, move), slanted)).toBeCloseTo(0)
    expect(snap({ x: 9, y: 377 }, [horizontal], { lockedAxis: 'y' })).toBeNull()
  })

  it('goes along a guide onto what the points line up with', () => {
    const line = { x1: 172, y1: 0, x2: 172, y2: 400 }
    const start = { x: 170, y: 400 }
    const move = snap(start, [slanted], { aligned: { x: { diff: 2, line } } })!
    const end = after(start, move)
    expect(end.x).toBeCloseTo(172)
    expect(getDistanceToGuideline(end, slanted)).toBeCloseTo(0)
    expect(move.lines).toContain(line)
  })

  it('gives way to a nearer node', () => {
    const line = { x1: 0, y1: 375, x2: 200, y2: 375 }
    expect(
      snap({ x: 200, y: 374 }, [horizontal], {
        aligned: { y: { diff: 1, line } },
      })
    ).toBeNull()
  })
})
