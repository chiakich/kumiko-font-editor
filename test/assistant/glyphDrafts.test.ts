// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData, GlyphData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'

const drawGlyphSheet = vi.hoisted(() =>
  vi.fn(async (glyphs: Array<{ label: string }>) => glyphs.length.toString())
)
vi.mock('@/features/common/assistant/drawGlyphSheet', () => ({
  drawGlyphSheet,
}))
vi.mock('@/components/ui/toaster', () => ({ toaster: { create: vi.fn() } }))
vi.mock(import('@/lib/glyph/glyphwikiVariants'), async (load) => ({
  ...(await load()),
  getGlyphwikiVariantMap: async () => new Map<string, string>(),
}))
vi.mock(import('@/lib/glyph/glyphwikiComposition'), async (load) => {
  const split = (first: string, second: string) => [
    { char: first, box: { x1: 10, y1: 0, x2: 80, y2: 200 }, variant: null },
    { char: second, box: { x1: 90, y1: 0, x2: 190, y2: 200 }, variant: null },
  ]
  return {
    ...(await load()),
    getGlyphwikiCompositionMap: async () =>
      new Map([
        ['明', split('日', '月')],
        ['請', split('言', '青')],
        ['晴', split('日', '青')],
        ['胡', split('古', '月')],
      ]),
  }
})

import { allowAssistantWriting } from '@/features/common/assistant/assistantPermission'
import { runAssistantTool } from '@/features/common/assistant/assistantTools'
import { useStore } from '@/store'

type Bar = [number, number, number, number]

const ladder = (xMin: number, xMax: number, bars: number): Bar[] => [
  [xMin, -200, xMin + 60, 800],
  [xMax - 60, -200, xMax, 800],
  ...Array.from({ length: bars }, (_, index): Bar => {
    const y = (index * 960) / (bars - 1) - 200
    return [xMin + 30, y, xMax - 30, y + 40]
  }),
]

const idOf = (character: string) =>
  `uni${character.codePointAt(0)!.toString(16).toUpperCase()}`

const glyph = (character: string, bars: Bar[], components: string[] = []) =>
  ({
    id: idOf(character),
    name: idOf(character),
    unicodes: [idOf(character).slice(3)],
    activeLayerId: 'regular',
    layerOrder: ['regular'],
    layers: {
      regular: {
        id: 'regular',
        name: 'Regular',
        type: 'master',
        associatedMasterId: 'regular',
        metrics: { width: 1000, lsb: 0, rsb: 0 },
        componentRefs: components.map((glyphId) => ({
          id: glyphId,
          glyphId,
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        })),
        anchors: [],
        guidelines: [],
        paths: bars.map(([xMin, yMin, xMax, yMax], index) => ({
          id: `p${index}`,
          closed: true,
          nodes: [
            [xMin, yMin],
            [xMax, yMin],
            [xMax, yMax],
            [xMin, yMax],
          ].map(([x, y], node) => ({
            id: `p${index}n${node}`,
            x,
            y,
            kind: 'oncurve',
            segmentType: 'line',
          })),
        })),
      },
    },
  }) as unknown as GlyphData

const ask = async (name: string, args: Record<string, unknown>) => {
  const { content, isError } = await runAssistantTool(name, args)
  const text = content.flatMap((part) => ('text' in part ? part.text : []))[0]!
  return isError ? { error: text } : JSON.parse(text)
}

const draft = async (request: Record<string, unknown>) =>
  (await ask('draft_glyphs', { glyphs: [request] }))[0]

const pathsOf = (character: string) =>
  getGlyphLayer(useStore.getState().fontData!.glyphs[idOf(character)], null)
    ?.paths

beforeEach(() => {
  drawGlyphSheet.mockClear()
  allowAssistantWriting(true)
  useStore.setState({
    projectId: `project-${Math.random()}`,
    activeMasterId: null,
    fontData: {
      unitsPerEm: 1000,
      lineMetricsHorizontalLayout: {
        ascender: { value: 800 },
        descender: { value: -200 },
      },
      glyphs: Object.fromEntries(
        [
          glyph('明', [...ladder(60, 390, 3), ...ladder(470, 940, 4)]),
          glyph('請', [...ladder(60, 390, 5), ...ladder(470, 940, 2)]),
        ].map((entry) => [entry.id, entry])
      ),
    } as unknown as FontData,
  })
})

it('drafts a character next to its sources without changing the font', async () => {
  const before = useStore.getState().fontData

  const report = await draft({ character: '晴' })

  expect(report).toMatchObject({
    character: '晴',
    width: 1000,
    parts: [
      { part: '日', from: '明' },
      { part: '青', from: '請' },
    ],
    canBeSaved: true,
  })
  expect(drawGlyphSheet.mock.calls[0]![0].map(({ label }) => label)).toEqual([
    '晴 (draft)',
    '明',
    '請',
  ])
  expect(useStore.getState().fontData).toBe(before)
})

it('changes only the parts that are named and remembers the others', async () => {
  const first = { xMin: 40, yMin: 100, xMax: 380, yMax: 700 }
  const second = { xMin: 500, yMin: 0, xMax: 900, yMax: 800 }
  await draft({ character: '晴' })
  await draft({ character: '晴', parts: [{ part: '日', box: first }] })

  const { parts } = await draft({
    character: '晴',
    parts: [{ part: '青', box: second }],
  })

  expect(parts.map(({ box }: { box: unknown }) => box)).toEqual([first, second])
  const fresh = await draft({ character: '晴' })
  expect(fresh.parts[0].box).not.toEqual(first)
})

it('explains what it cannot do and goes on with the rest', async () => {
  const reports = await ask('draft_glyphs', {
    glyphs: [
      { character: '胡' },
      { character: '海' },
      { character: '晴', parts: [{ part: '木' }] },
      { character: '晴', parts: [{ part: '日', box: { xMin: 5 } }] },
      { character: '明' },
      { character: '晴' },
    ],
  })

  expect(reports[0].missingParts[0].problem).toContain('古')
  expect(reports[1].problem).toContain('does not know the parts')
  expect(reports[2].problem).toContain('Give its box')
  expect(reports[3].problem).toContain('xMin < xMax')
  expect(reports[4].canBeSaved).toBe(false)
  expect(reports[5].canBeSaved).toBe(true)
})

it('takes parts from glyphs that are built from components', async () => {
  useStore.setState((state) => {
    const { [idOf('明')]: drawn, ...glyphs } = state.fontData!.glyphs
    const source = { ...drawn!, id: 'ming.part', unicodes: [] }
    const composed = glyph('明', [], ['ming.part'])
    return {
      fontData: {
        ...state.fontData!,
        glyphs: { ...glyphs, [source.id]: source, [composed.id]: composed },
      },
    }
  })

  const { parts, canBeSaved } = await draft({ character: '晴' })

  expect(canBeSaved).toBe(true)
  expect(parts[0]).toMatchObject({ part: '日', from: '明' })
})

it('saves only what was drafted, and only into empty places', async () => {
  await ask('draft_glyphs', {
    glyphs: [{ character: '晴' }, { character: '明' }, { character: '胡' }],
  })

  const result = await ask('save_glyphs', {
    characters: ['晴', '明', '胡', '海'],
  })

  expect(result.saved).toBe('晴')
  expect(
    result.notSaved.map(({ character }: { character: string }) => character)
  ).toEqual(['明', '胡', '海'])
  expect(pathsOf('晴')).toHaveLength(9)
  expect(pathsOf('明')).toHaveLength(11)

  const again = await ask('save_glyphs', { characters: ['晴'] })
  expect(again.saved).toBe('晴')
})

it('does not save without permission', async () => {
  allowAssistantWriting(false)
  await draft({ character: '晴' })

  const { error } = await ask('save_glyphs', { characters: ['晴'] })

  expect(error).toContain('not allowed')
  expect(pathsOf('晴')).toBeUndefined()
})
