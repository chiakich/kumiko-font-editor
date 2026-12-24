import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { makePath, on } from '@/lib/curves/testOutlines'
import { spaceEvenly } from '@/lib/spacing/evenSpacing'

type Place = [number, number]

// Made-up strokes, given by the middle of their line.
const makeBrush = (weight: number, isMing: boolean) => {
  const [flat, upright] = isMing ? [weight / 2, weight] : [weight, weight]
  const outline = (...places: Place[]) =>
    makePath(places.map(([x, y]) => on(Math.round(x), Math.round(y))))
  const row = (y: number, from: number, to: number) => {
    const [low, high] = [y - flat / 2, y + flat / 2]
    return isMing
      ? outline(
          [from, low],
          [to, low],
          [to - 45, high + 40],
          [to - 100, high],
          [from, high]
        )
      : outline([from, low], [to, low], [to, high], [from, high])
  }
  const post = (x: number, from: number, to: number) =>
    outline(
      [x - upright / 2, from],
      [x + upright / 2, from],
      [x + upright / 2, to],
      [x - upright / 2, to]
    )
  // From its upper to its lower end.
  const dot = (x: number, y: number, slant: number, height: number) => {
    const half = upright / 2
    return outline(
      [x + slant / 2 - half, y - height / 2],
      [x + slant / 2 + half, y - height / 2],
      [x - slant / 2 + half, y + height / 2],
      [x - slant / 2 - half, y + height / 2]
    )
  }
  const corner = (y: number, from: number, x: number, bottom: number) =>
    outline(
      [from, y - flat / 2],
      [x - upright / 2, y - flat / 2],
      [x - upright / 2, bottom],
      [x + upright / 2, bottom],
      [x + upright / 2, y + flat / 2],
      [from, y + flat / 2]
    )
  const box = (left: number, low: number, right: number, high: number) => [
    post(left, low - flat / 2, high + flat / 2),
    corner(high, left, right, low - flat / 2),
    row(low, left, right),
  ]
  return { row, post, dot, corner, box, flat, outline }
}
type Brush = ReturnType<typeof makeBrush>

// Drawn evenly, with the numbers of the strokes to be moved away.
const CHARACTERS: Record<string, [(brush: Brush) => PathData[], number[]]> = {
  王: [
    ({ row, post }) => [
      row(20, 50, 950),
      row(380, 150, 850),
      row(740, 90, 910),
      post(500, 20, 740),
    ],
    [1],
  ],
  羊: [
    ({ row, post, dot }) => [
      dot(280, 790, 40, 100),
      dot(720, 790, -40, 100),
      row(640, 100, 900),
      row(430, 150, 850),
      row(220, 50, 950),
      post(500, -80, 640),
    ],
    [3],
  ],
  平: [
    ({ row, post, dot }) => [
      row(740, 80, 920),
      dot(270, 535, 60, 90),
      dot(730, 535, -60, 90),
      row(330, 40, 960),
      post(500, -80, 740),
    ],
    [1, 2],
  ],
  立: [
    ({ row, dot }) => [
      dot(500, 790, 40, 90),
      row(640, 90, 910),
      dot(300, 330, 60, 260),
      dot(700, 330, -60, 260),
      row(20, 50, 950),
    ],
    [2, 3],
  ],
  主: [
    ({ row, post, dot, flat }) => [
      dot(500, 640 + flat / 2 + 40, 40, 110),
      row(640, 100, 900),
      row(330, 150, 850),
      row(20, 50, 950),
      post(500, 20, 640),
    ],
    [2],
  ],
  言: [
    ({ row, dot, box, flat }) => [
      dot(500, 660 + flat / 2 + 40, 40, 100),
      row(660, 50, 950),
      row(520, 180, 820),
      row(380, 180, 820),
      ...box(230, 20, 770, 240),
    ],
    [2, 3],
  ],
  隹: [
    ({ row, post, dot, flat }) => [
      dot(580, 620 + flat / 2 + 40, 40, 100),
      post(240, -80, 620),
      row(620, 240, 920),
      row(420, 240, 880),
      row(220, 240, 880),
      row(20, 240, 950),
      post(580, 20, 620),
    ],
    [3, 4],
  ],
  目: [
    ({ row, box }) => [
      ...box(230, 0, 770, 780),
      row(260, 230, 770),
      row(520, 230, 770),
    ],
    [3, 4],
  ],
  月: [
    ({ row, outline, flat }) => [
      outline(
        [180, -40],
        [240, -40],
        [240, 760 - flat / 2],
        [700, 760 - flat / 2],
        [700, 40],
        [580, 60],
        [630, -40],
        [780, -40],
        [780, 760 + flat / 2],
        [180, 760 + flat / 2]
      ),
      row(540, 230, 710),
      row(320, 230, 710),
    ],
    [1],
  ],
  旦: [
    ({ row, box }) => [
      ...box(260, 240, 740, 780),
      row(510, 260, 740),
      row(20, 50, 950),
    ],
    [3],
  ],
  里: [
    ({ row, post, box }) => [
      ...box(200, 380, 800, 780),
      row(580, 200, 800),
      row(200, 130, 870),
      row(20, 50, 950),
      post(500, 20, 780),
    ],
    [3, 4],
  ],
  書: [
    ({ row, post, box }) => [
      row(790, 200, 760),
      row(660, 60, 940),
      row(530, 200, 760),
      row(400, 150, 850),
      post(480, 400, 860),
      ...box(250, -30, 750, 270),
    ],
    [2],
  ],
}
const WEIGHTS = [30, 60, 90]

const lower = (path: PathData, by: number): PathData => ({
  ...path,
  nodes: path.nodes.map((node) => ({ ...node, y: node.y - by })),
})
const evened = (paths: PathData[]) => {
  const { shifts } = spaceEvenly(
    paths.map((path) => [path]),
    'y'
  )
  return shifts && paths.map((path, index) => lower(path, -shifts[index]!))
}

describe.each([false, true])('whole characters, Ming: %s', (isMing) => {
  it.each(Object.entries(CHARACTERS))(
    'puts %s right at any weight',
    (_, [draw, spoiled]) => {
      for (const weight of WEIGHTS) {
        const paths = draw(makeBrush(weight, isMing))
        const settled = evened(paths)!
        settled.forEach((path, index) => {
          const shift = path.nodes[0]!.y - paths[index]!.nodes[0]!.y
          expect(Math.abs(shift)).toBeLessThanOrEqual(2)
        })
        const lowered = paths.map((path, index) =>
          spoiled.includes(index) ? lower(path, 20 - (index % 2) * 7) : path
        )
        evened(lowered)!.forEach((path, index) => {
          const off = path.nodes[0]!.y - settled[index]!.nodes[0]!.y
          expect(Math.abs(off)).toBeLessThanOrEqual(2)
        })
      }
    }
  )
})

it.each(WEIGHTS)('keeps an upright on its strokes at weight %i', (weight) => {
  // The left side of 隹, whose strokes end on the upright.
  const { row, post } = makeBrush(weight, false)
  const paths = [
    post(120, 0, 800),
    post(300, -80, 620),
    row(620, 300, 900),
    row(20, 300, 900),
    post(900, 0, 800),
  ]
  const { shifts } = spaceEvenly(
    paths.map((path) => [path]),
    'x'
  )
  expect(new Set(shifts?.slice(1, 4) ?? [0]).size).toBe(1)
})

const shiftsOf = (paths: PathData[], axis: 'x' | 'y' = 'y') =>
  spaceEvenly(
    paths.map((path) => [path]),
    axis
  )

describe.each(WEIGHTS)('what does not move at weight %i', (weight) => {
  const sans = makeBrush(weight, false)
  const ming = makeBrush(weight, true)

  it('keeps the upright of 示 where it is', () => {
    for (const { row, post, dot, flat } of [sans, ming]) {
      expect(
        shiftsOf([
          row(740, 180, 820),
          row(480, 60, 940),
          post(500, -70, 480 + flat / 2),
          dot(240, 130, 60, 200),
          dot(760, 130, -60, 200),
        ])
      ).toEqual({ shifts: null, blocker: 'joined' })
    }
  })

  it('keeps a stroke that reaches the outer edge past its neighbour', () => {
    const { post, outline } = sans
    const half = weight / 2
    const bent = outline(
      [700 - half, 0],
      [700 + half, 0],
      [700 + half, 320 - half],
      [960, 320 - half],
      [960, 320 + half],
      [700 - half, 320 + half]
    )
    const { shifts } = shiftsOf(
      [post(100, 0, 700), post(300, 0, 700), bent, post(880, -60, 260)],
      'x'
    )
    expect(shifts).toEqual([0, 100, 0, 0])
  })

  it('keeps the last stroke of 春 between its bars and 日', () => {
    const { row, box, outline } = sans
    const half = weight / 2
    const drawn = [
      row(760, 130, 870),
      row(620, 180, 820),
      row(480, 60, 940),
      outline(
        [560, 480 - half],
        [860, 200 - half],
        [860, 200 + half],
        [560, 480 + half]
      ),
      ...box(320, -40, 700, 280),
      row(120, 320, 700),
    ]
    expect(shiftsOf(drawn)).toEqual({
      shifts: drawn.map(() => 0),
      isEven: false,
      blocker: null,
    })
  })

  it('puts the dots of 音 between bars that they do not push', () => {
    for (const { row, dot, box } of [sans, ming]) {
      const paths = [
        row(780, 120, 880),
        dot(320, 600, 40, 110),
        dot(680, 600, -40, 110),
        row(430, 50, 950),
        ...box(260, -40, 740, 280),
      ]
      const { shifts } = shiftsOf(paths)
      expect(shifts!.slice(3)).toEqual([0, 0, 0, 0])
      expect(shifts![1]).toBeGreaterThan(0)
      expect(shifts![2]).toBe(shifts![1])
    }
  })

  it('does not call 主 even while its dot is nearer', () => {
    const { row, post, dot, flat } = sans
    // The upright under it can hide the white below an upright dot.
    for (const slant of [40, 0]) {
      const paths = [
        dot(500, 640 + flat / 2 + 90, slant, 110),
        row(640, 100, 900),
        row(330, 150, 850),
        row(20, 50, 950),
        post(500, 20, 640),
      ]
      expect(shiftsOf(paths)).toEqual({
        shifts: [0, 0, 0, 0, 0],
        isEven: false,
        blocker: null,
      })
      expect(shiftsOf(paths.slice(1))).toMatchObject({ isEven: true })
    }
  })

  it('moves a long bar beside a short one, which is no dot', () => {
    const { row } = sans
    const paths = [
      row(0, 50, 950),
      row(200, 250, 800),
      row(500, 400, 640),
      row(900, 50, 950),
    ]
    expect(shiftsOf(paths).shifts).toEqual([0, 100, 100, 0])
  })

  it('rounds strokes at one height together', () => {
    const { row, post } = sans
    // Like 非, with half a unit between what both sides ask for.
    const { shifts } = shiftsOf([
      post(370, -80, 820),
      post(630, -80, 820),
      row(660, 60, 370),
      row(400, 60, 370),
      row(181, 60, 370),
      row(660, 630, 940),
      row(400, 630, 940),
      row(180, 630, 940),
    ])
    expect(shifts![3]).toBe(shifts![6])
    expect([20, 21]).toContain(shifts![3])
  })
})

it('calls 皿 even beside the triangle at the end of its bar', () => {
  const { row, post } = makeBrush(50, true)
  const uprights = [170, 390, 610, 830].map((x) => post(x, 40, 560))
  for (const top of [[], [row(547, 145, 855)]]) {
    const paths = [...uprights, row(40, 40, 960), ...top]
    expect(shiftsOf(paths, 'x')).toEqual({
      shifts: paths.map(() => 0),
      isEven: true,
      blocker: null,
    })
  }
})

it('keeps dots at one height that reach a little differently far', () => {
  // Like the heavy dots of 音, which lean apart.
  const { row, outline } = makeBrush(60, false)
  const upright = (x: number, low: number, high: number) =>
    outline([x, low], [x + 100, low], [x + 100, high], [x, high])
  expect(
    shiftsOf([
      row(790, 100, 900),
      upright(250, 482, 658),
      upright(650, 481, 663),
      row(330, 50, 950),
    ]).shifts
  ).toEqual([0, -11, -11, 0])
})
