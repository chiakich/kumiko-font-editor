import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { alignSharedPart, findSharedPart } from '@/lib/components/sharedPart'
import { parseCompositionLine } from '@/lib/glyph/glyphwikiComposition'

const compositionMap = new Map(
  [
    '湖\t氵:11,20,60,184:01\t胡:61,15,177,188:j',
    '湘\t⺡:11,20,62,184:01\t相:51,16,176,186:02',
    '胡\t古:14,15,106,156:j\t月:71,29,173,188:02',
    '相\t木:14,15,94,185:01\t目:108,30,172,168:j',
    '明\t日:20,30,80,170\t月:95,20,180,185',
    '林\t木:10,15,95,185\t木:100,15,190,185',
    '休\t亻:12,15,71,186\t木:78,14,190,185',
  ].map((line) => {
    const { target, parts } = parseCompositionLine(line)!
    return [target, parts] as const
  })
)
const find = (own: string, other: string, preferred: string | null = null) =>
  findSharedPart(
    compositionMap,
    (character) => (character === '⺡' ? '氵' : character),
    own,
    other,
    preferred
  )

const rect = (
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
): PathData => ({
  id: `${xMin},${yMin}`,
  closed: true,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], index) => ({
    id: `${xMin},${yMin},${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})
const water = (x: number, y = 0) =>
  [540, 250, -30].map((bar) => rect(x, bar + y, x + 200, bar + y + 34))
const frame = { advanceWidth: 1000, verticalBox: { top: 880, bottom: -120 } }
const draw = (...paths: PathData[]) => ({ paths, frame })

it('finds the same part under different names, the wanted one first', () => {
  expect(find('湖', '湘')?.character).toBe('氵')
  expect(find('湖', '湘', '⺡')?.character).toBe('氵')
  expect(find('湖', '明', '氵')?.character).toBe('月')
  expect(find('湖', '林')).toBeNull()
})

it('takes the occurrence that stands in the most similar place', () => {
  expect(find('休', '林')?.other?.box.x1).toBe(100)
  expect(find('林', '休')?.own?.box.x1).toBe(100)
})

it('treats a character as its own part', () => {
  const part = find('明', '月')!
  expect(part).toMatchObject({ character: '月', other: null })
  const shift = alignSharedPart(
    draw(rect(110, 50, 380, 700), rect(480, -40, 880, 760)),
    draw(rect(200, -40, 800, 760)),
    part
  )
  expect(shift).toEqual({ x: 180, y: 0 })
})

it('lays the parts over each other', () => {
  const part = find('湖', '湘')!
  expect(
    alignSharedPart(
      draw(...water(55), rect(310, -60, 885, 800)),
      draw(...water(75, 20), rect(300, -50, 880, 800)),
      part
    )
  ).toEqual({ x: -20, y: -20 })
})

it('does not count a stroke of the neighbour as the part', () => {
  const part = find('湖', '湘')!
  // The stem of 木 reaches into the box of 氵.
  const stem = rect(255, -50, 289, 800)
  expect(
    alignSharedPart(
      draw(...water(55), rect(310, -60, 885, 800)),
      draw(...water(75), stem, rect(295, -50, 880, 800)),
      part
    )
  ).toEqual({ x: -20, y: 0 })
})

it('works while only the part is drawn', () => {
  expect(
    alignSharedPart(
      draw(...water(55)),
      draw(...water(75), rect(300, -50, 880, 800)),
      find('湖', '湘')!
    )
  ).toEqual({ x: -20, y: 0 })
})

it('gives up when the strokes are joined or missing', () => {
  const part = find('湖', '湘')!
  const whole = draw(...water(75), rect(300, -50, 880, 800))
  expect(alignSharedPart(draw(rect(55, -60, 885, 800)), whole, part)).toBeNull()
  expect(alignSharedPart(draw(), whole, part)).toBeNull()
})

it('does not claim a part that caught a piece of its neighbour', () => {
  const part = find('湖', '湘')!
  // As many outlines, but the last one is joined with the neighbour.
  const joined = [
    rect(55, 540, 255, 574),
    rect(55, 250, 255, 284),
    rect(55, -30, 400, 4),
  ]
  expect(
    alignSharedPart(
      draw(...joined, rect(420, -60, 885, 800)),
      draw(...water(75), rect(310, -50, 880, 800)),
      part
    )
  ).toBeNull()
})

it('leaves out one stroke that was taken along', () => {
  const part = find('湖', '湘')!
  // A dot of the neighbour, close enough to count as a drop of the water.
  const dot = rect(275, 400, 320, 460)
  expect(
    alignSharedPart(
      draw(...water(55), dot, rect(340, -60, 885, 800)),
      draw(...water(75), rect(310, -50, 880, 800)),
      part
    )
  ).toEqual({ x: -20, y: 0 })
})

it('needs a closer fit where it leaves a stroke out', () => {
  const part = find('湖', '湘')!
  const [top, middle] = water(55)
  expect(
    alignSharedPart(
      draw(
        top!,
        middle!,
        rect(90, 60, 290, 94),
        rect(275, 400, 320, 460),
        rect(340, -60, 885, 800)
      ),
      draw(...water(75), rect(310, -50, 880, 800)),
      part
    )
  ).toBeNull()
})

it('tells curves by where they run, not by their handles', () => {
  const round = (x: number): PathData => ({
    id: `round${x}`,
    closed: true,
    nodes: [
      [x, 0],
      [x + 200, 0],
      [x + 200, 700],
      [x, 700],
    ].map(([left, y], index) => ({
      id: `${x},${index}`,
      x: left!,
      y: y!,
      kind: 'offcurve' as const,
      segmentType: 'quadratic' as const,
    })),
  })
  const part = { character: '月', own: null, other: null }
  expect(alignSharedPart(draw(round(100)), draw(round(140)), part)).toEqual({
    x: -40,
    y: 0,
  })
  expect(
    alignSharedPart(draw(round(100)), draw(rect(140, 0, 340, 700)), part)
  ).toBeNull()
})
