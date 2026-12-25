import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import type { DrawnCharacter } from '@/lib/components/glyphAssembly'
import { suggestWhole } from '@/lib/components/wholeCharacter'

type Bar = [xMin: number, yMin: number, xMax: number, yMax: number]
type Font = Record<string, DrawnCharacter>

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
// Two stems with bars between them at the given heights.
const ladder = (xMin: number, xMax: number, heights: number[]): Bar[] => [
  [xMin, 0, xMin + 50, 800],
  [xMax - 50, 0, xMax, 800],
  ...heights.map((y): Bar => [xMin + 25, y, xMax - 25, y + 40]),
]
const SUN = [0, 380, 760]
const MOON = [0, 250, 500, 760]
const BLUE = [100, 660]

const row = (...parts: Array<[string, number, number]>) =>
  parts.map(([char, x1, x2]) => ({
    char,
    box: { x1, y1: 0, x2, y2: 200 },
    variant: null,
  }))
const compositionMap = new Map([
  ['晴', row(['日', 10, 80], ['青', 90, 190])],
  ['明', row(['日', 10, 80], ['月', 90, 190])],
  ['旺', row(['日', 10, 80], ['王', 90, 190])],
  ['昨', row(['日', 10, 80], ['乍', 90, 190])],
  ['昭', row(['日', 10, 80], ['召', 90, 190])],
  ['萌', row(['明', 10, 150], ['艹', 160, 190])],
  ['盟', row(['明', 10, 150], ['皿', 160, 190])],
])

const left = (heights: number[]) => ladder(50, 390, heights)
const right = (heights: number[]) => ladder(460, 940, heights)
// Around 明, which is narrower in 萌 and 盟.
const nested = (sun: number[]) =>
  drawn(...ladder(50, 315, sun), ...ladder(365, 740, MOON), [800, 0, 940, 800])
const 青 = drawn(...ladder(60, 940, BLUE))
const 請 = { 請: drawn(...left(MOON), ...right(BLUE)) }
compositionMap.set('請', row(['言', 10, 80], ['青', 90, 190]))
const aloneSun = (heights: number[]) => drawn(...ladder(60, 940, heights))
const heavySun = drawn(
  [60, 0, 360, 800],
  [640, 0, 940, 800],
  [85, 0, 915, 190],
  [85, 240, 915, 560],
  [85, 610, 915, 800]
)
const 明 = drawn(...left(SUN), ...right(MOON))
const 旺 = drawn(...left(SUN), ...right(BLUE))
const 月 = drawn(...ladder(60, 940, MOON))
const 王 = drawn(...ladder(60, 940, BLUE))

const suggest = (given: Font, compositions = compositionMap) => {
  const font: Font = { 青, ...請, ...given }
  return suggestWhole({
    character: '晴',
    masters: [{ id: 'm', advanceWidth: 1000, drawn: [] }],
    compositionMap: compositions,
    drawnCharacters: Object.keys(font),
    loadCharacters: async (characters) => [
      new Map(
        characters.flatMap((character) =>
          font[character] ? [[character, font[character]]] : []
        )
      ),
    ],
    toForm: (part) => part,
    verticalBox: { top: 800, bottom: 0 },
  })
}
const countsOf = async (font: Font) =>
  (await suggest(font))?.layers[0]!.parts.map(({ paths }) => paths.length)

describe('proof that a part is whole', () => {
  it.each<[string, Font]>([
    ['the part stands alone too', { 明, 日: aloneSun(SUN) }],
    ['two kinds of characters agree', { 明, 旺, 月, 王 }],
    [
      'the part is shaped otherwise by itself',
      { 明, 旺, 月, 王, 日: heavySun },
    ],
    [
      'one family agrees with another',
      { 萌: nested(SUN), 盟: nested(SUN), 旺, 王 },
    ],
  ])('trusts a cut when %s', async (_, font) => {
    expect(await countsOf(font)).toEqual([5, 4])
  })

  it.each<[string, Font]>([
    [
      'the part has more outlines by itself',
      { 明, 旺, 昨: 旺, 昭: 旺, 月, 王, 日: aloneSun([...SUN, 430]) },
    ],
    [
      'the outlines are elsewhere in the part by itself',
      { 明, 旺, 月, 王, 日: aloneSun([0, 60, 120]) },
    ],
    ['only the part by itself is there', { 日: aloneSun(SUN) }],
    [
      'only characters with the same part around it agree',
      { 萌: nested(SUN), 盟: nested(SUN), 月, 艹: 月, 皿: 月 },
    ],
    [
      'the neighbour has a stroke too many',
      {
        明: drawn(...left(SUN), ...right([...MOON, 620])),
        旺: drawn(...left(SUN), ...right([...BLUE, 380])),
        月,
        王,
      },
    ],
    ['the neighbours are not known', { 明, 旺 }],
  ])('trusts no cut when %s', async (_, font) => {
    expect(await suggest(font)).toBeNull()
  })

  it('is not misled by a part that fills the whole of its character', async () => {
    const enclosed = new Map([
      ...compositionMap,
      ['日', row(['囗', 0, 75], ['一', 15, 60])] as const,
    ])
    expect(await suggest({ 日: drawn(...left(SUN)) }, enclosed)).toBeNull()
  })
})
