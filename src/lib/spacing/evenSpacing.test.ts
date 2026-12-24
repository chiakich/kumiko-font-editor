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
const even = (...shifts: number[]) =>
  expect.objectContaining({ shifts, blocker: null })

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

  it('tells whether all of the white is the same', () => {
    const rows = [
      box(0, 0, 900, 60),
      box(0, 200, 900, 260),
      box(0, 400, 900, 460),
    ]
    expect(shiftsOf(rows)).toMatchObject({ shifts: [0, 0, 0], isEven: true })
    // The dot is too small to make a row, and is nearer.
    const dot = box(420, 500, 480, 560)
    expect(shiftsOf([...rows, dot])).toMatchObject({
      shifts: [0, 0, 0, 0],
      isEven: false,
    })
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

describe('strokes that hold on to others', () => {
  it('keeps the feet of a box under its lowest stroke', () => {
    // Like 旦.
    expect(
      shiftsOf([
        box(200, 260, 260, 800),
        box(740, 260, 800, 800),
        box(200, 740, 800, 800),
        box(200, 500, 800, 560),
        box(200, 300, 800, 360),
        box(50, 0, 950, 60),
      ])
    ).toEqual(even(0, 0, 0, 20, 0, 0))
  })

  it('leaves a frame around others where it is, also below a stroke', () => {
    // Like 高 and 雨.
    const frame = makePath([
      on(100, 0),
      on(160, 0),
      on(160, 540),
      on(740, 540),
      on(740, 0),
      on(800, 0),
      on(800, 600),
      on(100, 600),
    ])
    expect(
      shiftsOf([
        box(50, 740, 850, 800),
        frame,
        box(250, 200, 650, 260),
        box(250, 60, 650, 120),
      ])
    ).toEqual(even(0, 0, 100, 0))
  })

  it('leaves a post with strokes on its side where it is', () => {
    expect(
      shiftsOf([
        box(0, 0, 900, 40),
        box(0, 240, 420, 280),
        box(0, 480, 420, 520),
        box(0, 720, 900, 760),
        box(420, 100, 480, 700),
      ])
    ).toEqual(even(0, 0, 0, 0, 0))
  })

  it('does not take a stroke off the end of its post', () => {
    expect(
      shiftsOf([
        box(0, 0, 900, 40),
        box(20, 120, 900, 160),
        box(0, 700, 900, 740),
        box(0, 20, 60, 300),
      ])
    ).toEqual({ shifts: null, blocker: 'unordered' })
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

  it('does not pull strokes apart that touch or overlap', () => {
    const high = box(0, 460, 900, 520)
    for (const middle of [box(0, 40, 900, 100), box(0, 60, 900, 120)]) {
      expect(shiftsOf([box(0, 0, 900, 60), middle, high])).toEqual({
        shifts: null,
        blocker: 'joined',
      })
    }
  })

  it('does not go by strokes that rise where others fall', () => {
    // Like 氵.
    expect(
      shiftsOf([
        slanted(60, 780, 210, 690, 40),
        slanted(20, 560, 170, 470, 40),
        slanted(40, 0, 200, 340, 60),
      ])
    ).toEqual({ shifts: null, blocker: 'unordered' })
  })

  it('does not move a slanted stroke past the outermost ones', () => {
    expect(
      shiftsOf([
        slanted(496, 20, 972, 72, 20),
        makePath([
          on(421, 130),
          on(933, 130),
          on(933, 478),
          on(893, 478),
          on(893, 170),
          on(421, 170),
        ]),
        slanted(329, 446, 760, 431, 56),
      ])
    ).toEqual({ shifts: null, blocker: 'unordered' })
  })

  it('stays where a stroke would run into a dot', () => {
    expect(
      shiftsOf([
        box(0, 0, 900, 40),
        box(0, 100, 900, 140),
        box(400, 160, 460, 200),
        box(0, 600, 380, 640),
        box(480, 600, 900, 640),
      ])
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

it('goes by open strokes too', () => {
  const line = (y: number) => makePath([on(0, y), on(900, y + 150)], false)
  expect(shiftsOf([line(0), line(100), line(500)])).toEqual(even(0, 150, 0))
})
