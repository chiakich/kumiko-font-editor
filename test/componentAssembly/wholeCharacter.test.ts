import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import type { DrawnCharacter } from '@/lib/components/glyphAssembly'
import { suggestWhole, type WholeMaster } from '@/lib/components/wholeCharacter'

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
// Two stems with bars between them, as many as asked for.
const ladder = (xMin: number, xMax: number, bars: number, stem = 60): Bar[] => [
  [xMin, 0, xMin + stem, 800],
  [xMax - stem, 0, xMax, 800],
  ...Array.from({ length: bars }, (_, index): Bar => {
    const y = (index * 760) / (bars - 1)
    return [xMin + stem / 2, y, xMax - stem / 2, y + 40]
  }),
]

const split = (first: string, second: string) => [
  { char: first, box: { x1: 10, y1: 0, x2: 80, y2: 200 }, variant: null },
  { char: second, box: { x1: 90, y1: 0, x2: 190, y2: 200 }, variant: null },
]
const compositionMap = new Map([
  ['明', split('日', '月')],
  ['請', split('言', '青')],
  ['晴', split('日', '青')],
  ['胡', split('日', '月')],
  ['諸', split('言', '青')],
])
type Font = Record<string, DrawnCharacter>
const alone = (stem = 60): Font => ({
  日: drawn(...ladder(60, 940, 3, stem)),
  青: drawn(...ladder(60, 940, 2, stem)),
})
// A second character for each part, which confirms how it is cut.
const withSecond = (font: Font): Font => ({
  ...alone(font === bold ? 90 : 60),
  ...font,
  ...(font.明 && { 胡: font.明 }),
  ...(font.請 && { 諸: font.請 }),
})
const regular: Font = {
  明: drawn(...ladder(60, 390, 3), ...ladder(470, 940, 4)),
  請: drawn(...ladder(60, 390, 5), ...ladder(470, 940, 2)),
}
const bold: Font = {
  明: drawn(...ladder(50, 400, 3, 90), ...ladder(460, 950, 4, 90)),
  請: drawn(...ladder(50, 400, 5, 90), ...ladder(460, 950, 2, 90)),
}

const master = (id: string, paths: PathData[] = []): WholeMaster => ({
  id,
  advanceWidth: 1000,
  drawn: paths,
})
const suggest = (
  given: Font[] = [regular],
  masters = given.map((_, index) => master(`m${index}`)),
  overrides: Partial<Parameters<typeof suggestWhole>[0]> = {}
) => {
  const fonts = given.map(withSecond)
  return suggestWhole({
    character: '晴',
    masters,
    compositionMap,
    drawnCharacters: Object.keys(fonts[0]!),
    loadCharacters: async (characters) =>
      fonts.map(
        (font) =>
          new Map(
            characters.flatMap((character) =>
              font[character] ? [[character, font[character]]] : []
            )
          )
      ),
    toForm: (part) => part,
    verticalBox: { top: 800, bottom: 0 },
    ...overrides,
  })
}
const sourcesOf = ({ parts }: { parts: Array<{ from: string }> }) =>
  parts.map(({ from }) => from)

describe('suggestWhole', () => {
  it('puts the whole character together', async () => {
    const [layer] = (await suggest())!.layers
    expect(sourcesOf(layer!)).toEqual(['明', '請'])
    expect(layer!.parts.map(({ paths }) => paths.length)).toEqual([5, 4])
    expect(layer!.parts[0]!.places).toEqual([
      { form: '日', box: { x1: 10, y1: 0, x2: 80, y2: 200 } },
    ])
  })

  it.each([
    ['a part is missing', { 明: regular.明! }],
    [
      'the parts cannot be kept apart',
      {
        明: drawn(...ladder(60, 390, 3), ...ladder(470, 940, 4)),
        請: drawn(...ladder(20, 40, 5), ...ladder(60, 940, 2)),
      },
    ],
    [
      'strokes of a part were lost',
      { ...regular, 明: drawn([110, 0, 340, 800], ...ladder(470, 940, 4)) },
    ],
  ])('says nothing when %s', async (_, font) => {
    expect(await suggest([font])).toBeNull()
  })

  it('says nothing when a single character has one of the parts', async () => {
    expect(
      await suggest([regular], undefined, {
        drawnCharacters: ['明', '請', '諸'],
      })
    ).toBeNull()
  })

  it('stops when the answer is not needed any more', async () => {
    await expect(
      suggest([regular], undefined, {
        pause: () => Promise.reject(new Error('stop')),
      })
    ).rejects.toThrow('stop')
  })

  it('says nothing about a character whose parts are not known', async () => {
    expect(
      await suggest([regular], [master('m')], { character: '〇' })
    ).toBeNull()
  })

  it('takes the same outlines in every master', async () => {
    const whole = await suggest([regular, bold])

    expect(whole!.layers.map(({ masterId }) => masterId)).toEqual(['m0', 'm1'])
    const [light, heavy] = whole!.layers
    expect(sourcesOf(heavy!)).toEqual(sourcesOf(light!))
    expect(
      heavy!.parts.map(({ paths }) => paths.map(({ nodes }) => nodes.length))
    ).toEqual(
      light!.parts.map(({ paths }) => paths.map(({ nodes }) => nodes.length))
    )
    expect(heavy!.parts[0]!.paths[0]!.nodes[1]!.x).toBeGreaterThan(
      light!.parts[0]!.paths[0]!.nodes[1]!.x
    )
  })

  it('leaves out a master that does not have the sources', async () => {
    const whole = await suggest([regular, { 明: bold.明! }])

    expect(whole!.layers.map(({ masterId }) => masterId)).toEqual(['m0'])
  })

  it('says nothing when a master builds the sources in another way', async () => {
    const other = {
      ...bold,
      請: drawn(...ladder(50, 400, 5, 90), ...ladder(460, 950, 3, 90)),
    }
    expect(await suggest([regular, other])).toBeNull()
  })

  it('has to fit what another master has', async () => {
    const same = [...ladder(50, 400, 3, 90), ...ladder(460, 950, 2, 90)]
    const whole = await suggest(
      [regular, bold],
      [master('m0'), master('m1', drawn(...same).paths)]
    )
    expect(whole!.layers.map(({ masterId }) => masterId)).toEqual(['m0'])

    const unlike = [...ladder(50, 400, 4, 90), ...ladder(460, 950, 2, 90)]
    expect(
      await suggest(
        [regular, bold],
        [master('m0'), master('m1', drawn(...unlike).paths)]
      )
    ).toBeNull()
  })
})
