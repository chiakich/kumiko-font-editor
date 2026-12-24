import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { makePath, off, on, quad } from '@/lib/curves/testOutlines'
import { spaceEvenly } from '@/lib/spacing/evenSpacing'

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
const slanted = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  weight: number
) =>
  makePath([on(x1, y1), on(x2, y2), on(x2, y2 + weight), on(x1, y1 + weight)])
const shiftsOf = (
  shapes: Array<PathData | PathData[]>,
  axis: 'x' | 'y' = 'y'
) =>
  spaceEvenly(
    shapes.map((shape) => [shape].flat()),
    axis
  )
const even = (...shifts: number[]) => ({ shifts, blocker: null })

describe('sharing the white between strokes', () => {
  it('evens the white and not the middles', () => {
    // 60, 20 and 100 thick, with 780 - 180 of white for two gaps.
    expect(
      shiftsOf([
        box(0, 0, 900, 60),
        box(100, 100, 800, 120),
        box(0, 680, 900, 780),
      ])
    ).toEqual(even(0, 260, 0))
  })

  it('takes any order and any number', () => {
    expect(
      shiftsOf([
        box(0, 300, 900, 320),
        box(0, 600, 900, 620),
        box(0, 0, 900, 20),
        box(0, 100, 900, 120),
      ])
    ).toEqual(even(100, 0, 0, 100))
  })

  it('works sideways', () => {
    expect(
      shiftsOf(
        [box(0, 0, 60, 800), box(100, 50, 160, 800), box(500, 0, 560, 800)],
        'x'
      )
    ).toEqual(even(0, 150, 0))
  })

  it('stays in whole units and is done after one time', () => {
    const rows = [
      box(0, 0, 900, 50),
      box(0, 100, 900, 150),
      box(0, 301, 900, 350),
    ]
    expect(shiftsOf(rows)).toEqual(even(0, 51, 0))
    rows[1] = box(0, 151, 900, 201)
    expect(shiftsOf(rows)).toEqual(even(0, 0, 0))
  })

  it('measures slanted strokes across the white', () => {
    // Their boxes overlap.
    expect(
      shiftsOf([
        slanted(100, 0, 900, 200, 50),
        slanted(100, 100, 900, 300, 50),
        slanted(100, 500, 900, 700, 50),
      ])
    ).toEqual(even(0, 150, 0))
  })

  it('does not go by the triangle at the end of a stroke', () => {
    const serif = (y: number, height: number) =>
      makePath([
        on(100, y),
        on(900, y),
        on(840, y + height),
        on(780, y + 20),
        on(100, y + 20),
      ])
    expect(shiftsOf([serif(0, 90), serif(100, 40), serif(400, 90)])).toEqual(
      even(0, 100, 0)
    )
  })

  it('goes by the curve of a quadratic contour', () => {
    const round = makePath([
      quad(200, 100),
      off(300, 200),
      quad(200, 300),
      off(100, 200),
    ])
    expect(
      shiftsOf([box(0, 0, 50, 400), round, box(450, 0, 500, 400)], 'x')
    ).toMatchObject({ blocker: null, shifts: [0, 50, 0] })
  })

  it('evens strokes that overlap while there is white to share', () => {
    expect(
      shiftsOf([
        box(0, 0, 900, 60),
        box(0, 40, 900, 100),
        box(0, 460, 900, 520),
      ])
    ).toEqual(even(0, 190, 0))
  })
})

describe('strokes that belong to a frame', () => {
  const frame = [box(100, 0, 800, 800), box(160, 60, 740, 740, true)]

  it('spreads strokes inside of an outline with a hole', () => {
    expect(
      shiftsOf([frame, box(160, 100, 740, 160), box(160, 300, 740, 360)])
    ).toEqual(even(0, 147, 193))
  })

  it('puts a single stroke in the middle of a frame', () => {
    expect(shiftsOf([frame, box(160, 100, 740, 160)])).toEqual(even(0, 270))
  })

  it('moves an outline with a hole in one piece', () => {
    const small = [box(300, 100, 600, 300), box(340, 140, 560, 260, true)]
    expect(
      shiftsOf([box(100, 0, 800, 50), small, box(100, 650, 800, 700)])
    ).toEqual(even(0, 150, 0))
  })

  it('leaves strokes that run across where they are', () => {
    // 王 and the parts of 目.
    expect(
      shiftsOf([
        box(420, 0, 480, 800),
        box(100, 740, 800, 800),
        box(150, 500, 750, 560),
        box(50, 0, 850, 60),
      ])
    ).toEqual(even(0, 0, -130, 0))
    const corner = makePath([
      on(100, 740),
      on(740, 740),
      on(740, 0),
      on(800, 0),
      on(800, 800),
      on(100, 800),
    ])
    expect(
      shiftsOf([
        box(100, 0, 160, 800),
        corner,
        box(160, 560, 740, 620),
        box(160, 300, 740, 360),
        box(160, 0, 740, 60),
      ])
    ).toEqual(even(0, 0, -67, -53, 0))
  })
})

describe('when it does not apply', () => {
  it('needs something between two others', () => {
    expect(shiftsOf([box(0, 0, 900, 60), box(0, 300, 900, 360)])).toEqual({
      shifts: null,
      blocker: 'few',
    })
    expect(
      shiftsOf([[box(0, 0, 900, 900), box(60, 60, 840, 840, true)]])
    ).toEqual({ shifts: null, blocker: 'few' })
  })

  it('does not push strokes apart that have no room', () => {
    expect(
      shiftsOf([box(0, 0, 900, 60), box(0, 40, 900, 100), box(0, 80, 900, 140)])
    ).toEqual({ shifts: null, blocker: 'crowded' })
  })

  it('does not order strokes that lie side by side', () => {
    const rows = [
      box(0, 0, 900, 60),
      box(100, 300, 800, 360),
      box(0, 680, 900, 740),
    ]
    expect(shiftsOf(rows, 'x')).toEqual({ shifts: null, blocker: 'unordered' })
  })
})

it('goes by the boxes of dots that no line meets', () => {
  expect(
    shiftsOf([
      box(0, 0, 100, 100),
      box(200, 150, 300, 250),
      box(400, 700, 500, 800),
    ])
  ).toEqual(even(0, 200, 0))
})
