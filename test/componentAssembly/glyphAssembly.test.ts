import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import {
  assembleGlyph,
  type DrawnCharacter,
} from '@/lib/components/glyphAssembly'
import { measureStemWidths } from '@/lib/components/partScaling/stems'

type Bar = [xMin: number, yMin: number, xMax: number, yMax: number]

const bar = ([xMin, yMin, xMax, yMax]: Bar, index: number): PathData => ({
  id: `p${index}`,
  closed: true,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], node) => ({
    id: `p${index}-${node}`,
    x: x!,
    y: y!,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})

const drawn = (...bars: Bar[]): DrawnCharacter => ({
  paths: bars.map(bar),
  advanceWidth: 1000,
})

// Two stems of 60 with bars of 40, as many as asked for.
const ladder = (xMin: number, xMax: number, bars: number): Bar[] => [
  [xMin, 0, xMin + 60, 800],
  [xMax - 60, 0, xMax, 800],
  ...Array.from({ length: bars }, (_, index): Bar => {
    const y = (index * 760) / (bars - 1)
    return [xMin + 30, y, xMax - 30, y + 40]
  }),
]

const box = (x1: number, x2: number) => ({ x1, y1: 0, x2, y2: 200 })
const left = box(10, 80)
const right = box(90, 190)
const split = (first: string, second: string) => [
  { char: first, box: left, variant: null },
  { char: second, box: right, variant: null },
]

const compositionMap = new Map([
  ['明', split('日', '月')],
  ['請', split('言', '青')],
  ['晴', split('日', '青')],
])

const font: Record<string, DrawnCharacter> = {
  明: drawn(...ladder(60, 390, 3), ...ladder(470, 940, 4)),
  請: drawn(...ladder(60, 390, 5), ...ladder(470, 940, 2)),
}

const assemble = (
  overrides: Partial<Parameters<typeof assembleGlyph>[0]> = {}
) =>
  assembleGlyph({
    character: '晴',
    layout: split('日', '青').map(({ char, box }) => ({
      part: char,
      slot: box,
    })),
    compositionMap,
    drawnCharacters: Object.keys(font),
    loadCharacters: async (characters) =>
      new Map(characters.map((character) => [character, font[character]!])),
    toForm: (part) => part,
    advanceWidth: 1000,
    verticalBox: { top: 800, bottom: 0 },
    ...overrides,
  })

describe('assembleGlyph', () => {
  it('takes each part from a character that has it in the same place', async () => {
    const { parts, missing, overlap } = await assemble()

    expect(missing).toEqual([])
    expect(overlap).toBe(0)
    expect(parts.map(({ from, layout }) => [layout.part, from])).toEqual([
      ['日', '明'],
      ['青', '請'],
    ])
    expect(parts.map(({ paths }) => getPathsBounds(paths))).toEqual([
      { xMin: 60, yMin: 0, xMax: 390, yMax: 800 },
      { xMin: 470, yMin: 0, xMax: 940, yMax: 800 },
    ])
  })

  it('keeps the strokes as heavy when a part gets another box', async () => {
    const target = { xMin: 100, yMin: 200, xMax: 340, yMax: 700 }
    const { parts } = await assemble({
      layout: [{ part: '日', slot: left, box: target }],
    })

    expect(getPathsBounds(parts[0]!.paths)).toEqual(target)
    expect(Math.round(measureStemWidths(parts[0]!.paths)!.x / 2)).toBe(30)
  })

  it('fits a whole character into a narrow slot', async () => {
    const whole = drawn(...ladder(200, 800, 3))
    const { parts } = await assemble({
      layout: [{ part: '日', slot: box(60, 100) }],
      drawnCharacters: ['日'],
      loadCharacters: async () => new Map([['日', whole]]),
    })

    expect(parts[0]!.issues).not.toContain('invalidBox')
    expect(getPathsBounds(parts[0]!.paths)).toMatchObject({
      xMin: 340,
      xMax: 460,
    })
  })

  it('never uses the character itself', async () => {
    const { parts } = await assemble({
      drawnCharacters: ['晴', '明', '請'],
    })

    expect(parts.map(({ from }) => from)).toEqual(['明', '請'])
  })

  it('says which parts the font does not have', async () => {
    const { parts, missing } = await assemble({ drawnCharacters: ['明'] })

    expect(parts).toHaveLength(1)
    expect(missing).toEqual([{ part: '青', slot: right }])
  })

  it('does not take a part from another character than the chosen one', async () => {
    const { missing } = await assemble({
      layout: [{ part: '日', slot: left, from: '請' }],
    })

    expect(missing).toHaveLength(1)
  })

  it('notices parts that lie on each other', async () => {
    const shared = { xMin: 60, yMin: 0, xMax: 390, yMax: 800 }
    const { overlap } = await assemble({
      layout: [
        { part: '日', slot: left, box: shared },
        { part: '青', slot: right, box: shared },
      ],
    })

    expect(overlap).toBeGreaterThan(0.5)
  })

  const bounds = ({ paths }: { paths: PathData[] }) => getPathsBounds(paths)!

  it('follows a font that draws far below the boxes', async () => {
    const { parts } = await assemble({
      verticalBox: { top: 950, bottom: 150 },
    })

    expect(parts.map(bounds)).toMatchObject([
      { yMin: 0, yMax: 800 },
      { yMin: 0, yMax: 800 },
    ])
  })

  it('looks at the neighbour for a part that only stands alone', async () => {
    const lonely: Record<string, DrawnCharacter> = {
      請: font.請!,
      日: drawn(...ladder(200, 800, 3)),
    }
    const { parts } = await assemble({
      drawnCharacters: Object.keys(lonely),
      loadCharacters: async (characters) =>
        new Map(characters.map((character) => [character, lonely[character]!])),
    })

    expect(Math.abs(bounds(parts[0]!).xMax - 390)).toBeLessThan(10)
  })

  it('moves parts apart that would touch', async () => {
    const wide: Record<string, DrawnCharacter> = {
      ...font,
      明: drawn(...ladder(60, 465, 3), ...ladder(545, 940, 4)),
      請: drawn(...ladder(60, 380, 5), ...ladder(460, 940, 2)),
    }
    const { parts, overlap } = await assemble({
      loadCharacters: async (characters) =>
        new Map(characters.map((character) => [character, wide[character]!])),
    })

    expect(overlap).toBe(0)
    expect(bounds(parts[1]!).xMin - bounds(parts[0]!).xMax).toBeGreaterThan(40)
  })

  it('leaves a thin part its stroke beside a box that was chosen', async () => {
    const above = { x1: 10, y1: 10, x2: 190, y2: 100 }
    const below = { x1: 10, y1: 104, x2: 190, y2: 112 }
    const source = drawn([60, 420, 940, 780], [60, 330, 940, 380])
    const { parts } = await assemble({
      character: '旦',
      layout: [
        {
          part: '日',
          slot: above,
          box: { xMin: 60, yMin: 345, xMax: 940, yMax: 780 },
        },
        { part: '一', slot: below },
      ],
      compositionMap: new Map([
        [
          '亘',
          [
            { char: '日', box: above, variant: null },
            { char: '一', box: below, variant: null },
          ],
        ],
      ]),
      drawnCharacters: ['亘'],
      loadCharacters: async () => new Map([['亘', source]]),
    })
    expect(parts[1]!.issues).not.toContain('invalidBox')
    expect(parts[1]!.box.yMax - parts[1]!.box.yMin).toBeGreaterThan(40)
  })

  const like = async (sources: Record<string, DrawnCharacter>) =>
    assemble({
      layout: [{ part: '日', slot: left }],
      compositionMap: new Map(
        Object.keys(sources).map((source) => [source, split('日', '月')])
      ),
      drawnCharacters: Object.keys(sources),
      loadCharacters: async (characters) =>
        new Map(
          characters.flatMap((character) =>
            sources[character] ? [[character, sources[character]]] : []
          )
        ),
    })
  const month = ladder(470, 940, 4)

  it('is less sure of a part the fewer sources look like it', async () => {
    const three = drawn(...ladder(60, 390, 3), ...month)
    const two = drawn(...ladder(60, 390, 2), ...month)
    const alike = await like({ 明: three, 朋: three, 胡: three })
    const mixed = await like({ 明: three, 朋: three, 胡: two })

    expect(alike.parts[0]!.certainty).toBe(1)
    expect(mixed.parts[0]!.paths).toHaveLength(5)
    expect(mixed.parts[0]!.certainty).toBeCloseTo(2 / 3)
    expect(mixed.parts[0]!.outlines).toEqual([0, 1, 2, 3, 4])
  })

  it('trusts no cut that leaves much of its place empty', async () => {
    const lost = drawn([110, 0, 340, 800], ...month)
    const { parts } = await like({ 明: lost, 朋: lost })

    expect(parts[0]!.certainty).toBe(0)
  })

  it('trusts no cut that is built and looks unlike the character', async () => {
    const solid = drawn([60, 0, 390, 800], ...month)
    const { parts } = await like({
      明: solid,
      朋: solid,
      胡: solid,
      日: drawn(...ladder(200, 800, 3)),
    })

    expect(parts[0]!.paths).toHaveLength(1)
    expect(parts[0]!.certainty).toBe(0)
  })
})
