// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData, GlyphData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'

const drawGlyphSheet = vi.hoisted(() =>
  vi.fn(async (glyphs: Array<{ label: string }>) => glyphs.length.toString())
)
vi.mock(import('@/features/common/assistant/drawGlyphSheet'), async (load) => ({
  ...(await load()),
  drawGlyphSheet: drawGlyphSheet as never,
}))
const loadClosure = vi.hoisted(() => vi.fn<() => Promise<unknown[]>>())
vi.mock(import('@/lib/project/projectRepository'), async (load) => ({
  ...(await load()),
  loadProjectGlyphGeometryClosure: loadClosure as never,
}))
vi.mock('@/components/ui/toaster', () => ({ toaster: { create: vi.fn() } }))
vi.mock(import('@/lib/glyph/glyphwikiVariants'), async (load) => ({
  ...(await load()),
  getGlyphwikiVariantMap: async () => new Map<string, string>(),
}))
vi.mock(import('@/lib/glyph/glyphwikiComposition'), async (load) => {
  const original = await load()
  const split = (first: string, second: string) => [
    { char: first, box: { x1: 10, y1: 0, x2: 80, y2: 200 }, variant: null },
    { char: second, box: { x1: 90, y1: 0, x2: 190, y2: 200 }, variant: null },
  ]
  const known = new Map([
    ['明', split('日', '月')],
    ['請', split('言', '青')],
    ['晴', split('日', '青')],
    ['胡', split('古', '月')],
  ])
  return {
    ...original,
    getGlyphwikiComposition: async (character: string) =>
      known.get(character) ?? null,
    getGlyphwikiCompositionMap: async () => known,
    getEstimatedCompositionMap: async () =>
      new Map([['朋', split('月', '月')]]),
  }
})

import { allowAssistantWriting } from '@/features/common/assistant/assistantPermission'
import { runAssistantTool } from '@/features/common/assistant/assistantTools'
import { withDraftSavesHeld } from '@/lib/project/flushPendingDraft'
import { getPathsBounds } from '@/lib/components/componentAssembly'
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

const addGlyphs = (...added: GlyphData[]) =>
  useStore.setState((state) => ({
    fontData: {
      ...state.fontData!,
      glyphs: {
        ...state.fontData!.glyphs,
        ...Object.fromEntries(added.map((entry) => [entry.id, entry])),
      },
    },
  }))

const withoutOutlines = (glyph: GlyphData, hasDrawableContent: boolean) => ({
  ...glyph,
  layers: undefined,
  hasDrawableContent,
})

const reloadProject = (projectId = useStore.getState().projectId!) =>
  useStore
    .getState()
    .loadProjectState(projectId, 'Font', useStore.getState().fontData!)

const pathsOf = (character: string) =>
  getGlyphLayer(useStore.getState().fontData!.glyphs[idOf(character)], null)
    ?.paths

beforeEach(() => {
  drawGlyphSheet.mockClear()
  allowAssistantWriting(true)
  useStore.setState({
    hasSaveConflict: false,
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
  const untouched = await draft({ character: '晴' })
  const wide = { xMin: 40, yMin: 0, xMax: 480, yMax: 800 }
  const beside = await draft({
    character: '晴',
    parts: [{ part: '日', box: wide }],
  })
  expect(beside.parts[1]).toEqual(untouched.parts[1])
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

it('does not save into a project that is about to be replaced', async () => {
  await draft({ character: '晴' })
  const { projectId } = useStore.getState()

  const during = await withDraftSavesHeld(projectId!, () =>
    ask('save_glyphs', { characters: ['晴'] })
  )
  useStore.setState({ hasSaveConflict: true })
  const inConflict = await ask('save_glyphs', { characters: ['晴'] })

  expect(during.error).toContain('another version')
  expect(inConflict.error).toContain('another window')
  expect(pathsOf('晴')).toBeUndefined()
})

it('does not save when the project is reloaded while it reads', async () => {
  await draft({ character: '晴' })
  addGlyphs(withoutOutlines(glyph('晴', []), false))
  loadClosure.mockImplementationOnce(async () => {
    reloadProject()
    return [glyph('晴', [])]
  })

  const { error } = await ask('save_glyphs', { characters: ['晴'] })

  expect(error).toContain('updated the font')
  expect(useStore.getState().fontData!.glyphs[idOf('晴')]!.layers).toBe(
    undefined
  )
})

it.each([
  ['reloaded', undefined],
  ['switched', 'another-project'],
])('drops a draft when the project is %s meanwhile', async (_, projectId) => {
  const { fontData } = useStore.getState()
  const drawn = fontData!.glyphs[idOf('明')]!
  addGlyphs(withoutOutlines(drawn, true))
  loadClosure.mockImplementationOnce(async () => {
    reloadProject(projectId)
    return [drawn]
  })

  const { error } = await ask('draft_glyphs', { glyphs: [{ character: '晴' }] })

  expect(error).toContain('updated the font')
})

it('rejects sizes that cannot be meant', async () => {
  const box = { xMin: 0, yMin: 0, xMax: 400, yMax: 800 }
  const problemOf = async (request: Record<string, unknown>) =>
    (await draft({ character: '晴', ...request })).problem
  const problemOfBox = (changes: Partial<typeof box>) =>
    problemOf({ parts: [{ part: '日', box: { ...box, ...changes } }] })

  expect(await problemOfBox({ xMax: 1e300 })).toContain('x from -2000 to 3000')
  expect(await problemOfBox({ yMin: -9000 })).toContain('y from -2200 to 2800')
  expect(await problemOfBox({ xMax: 1 })).toContain('at least 5')
  for (const width of [0.2, -5, 1e300, Number.NaN, '900']) {
    expect(await problemOf({ width })).toContain('from 1 to 4000')
  }
  expect((await draft({ character: '晴', width: 900 })).width).toBe(900)
})

it('does not offer broken outlines for saving', async () => {
  const drawSun = async (box: Record<string, number>, x?: number) => {
    const sun = glyph('日', ladder(100, 900, 9))
    sun.layers!.regular!.paths[2]!.nodes[1]!.x = x ?? 870
    addGlyphs(sun)
    return draft({ character: '晴', parts: [{ part: '日', from: '日', box }] })
  }

  const tiny = await drawSun({ xMin: 0, yMin: 0, xMax: 8, yMax: 8 })
  const endless = await drawSun(
    { xMin: 0, yMin: 0, xMax: 400, yMax: 800 },
    Number.NaN
  )

  expect(tiny.parts[0].warnings).toContain('A counter closed up.')
  expect(tiny.canBeSaved).toBe(false)
  expect(endless.parts[0].from).toBe('日')
  expect(endless.canBeSaved).toBe(false)
})

it('leaves characters empty that are blank on purpose', async () => {
  const parts = [
    { part: '日', box: { xMin: 0, yMin: 0, xMax: 400, yMax: 800 } },
  ]
  const missing = await draft({ character: '\u3000', parts })
  addGlyphs(glyph(' ', []))
  const existing = await draft({ character: ' ', parts })

  expect(missing.problem).toContain('blank on purpose')
  expect(existing.problem).toContain('blank on purpose')
})

it('uses the drawn glyph when an empty one has the same character', async () => {
  const { [idOf('明')]: drawn, ...glyphs } =
    useStore.getState().fontData!.glyphs
  useStore.setState((state) => ({
    fontData: {
      ...state.fontData!,
      glyphs: {
        empty: { ...glyph('明', []), id: 'empty' },
        ...glyphs,
        [idOf('明')]: drawn!,
      },
    },
  }))

  expect(await ask('check_characters', { text: '明' })).toMatchObject({
    drawn: '明',
    empty: '',
  })
  expect((await draft({ character: '晴' })).canBeSaved).toBe(true)
})

it('saves only one of two characters that share a glyph', async () => {
  const shared = glyph('晴', [])
  addGlyphs({ ...shared, unicodes: [...shared.unicodes!, '80E1'] })
  await draft({ character: '晴' })
  await draft({
    character: '胡',
    parts: [{ part: '日', box: { xMin: 0, yMin: 0, xMax: 400, yMax: 800 } }],
  })

  const result = await ask('save_glyphs', { characters: ['晴', '胡'] })

  expect(result.saved).toBe('晴')
  expect(result.notSaved).toEqual([
    { character: '胡', problem: expect.stringContaining('same glyph as 晴') },
  ])
  expect(pathsOf('晴')).toHaveLength(9)
})

it('says which characters were too many for one call', async () => {
  const characters = Array.from({ length: 52 }, (_, index) =>
    String.fromCodePoint(0x4e00 + index)
  )
  const reports = await ask('draft_glyphs', {
    glyphs: characters.slice(0, 14).map((character) => ({ character })),
  })
  const { notSaved } = await ask('save_glyphs', { characters })

  expect(reports).toHaveLength(14)
  expect(reports[13]).toMatchObject({
    character: characters[13],
    canBeSaved: false,
    problem: expect.stringContaining('at most 12'),
  })
  expect(notSaved).toHaveLength(52)
  expect(notSaved[51].problem).toContain('at most 50')
})

it('says when the curves of two parts cannot be mixed', async () => {
  const bend = (character: string, segmentType: 'cubic' | 'quadratic') => {
    const { layers } = structuredClone(
      useStore.getState().fontData!.glyphs[idOf(character)]!
    )
    for (const { nodes } of layers!.regular!.paths) {
      Object.assign(nodes[2]!, { segmentType })
    }
    return { ...glyph(character, []), layers }
  }
  addGlyphs(bend('明', 'cubic'), bend('請', 'quadratic'))

  const { missingParts } = await draft({ character: '晴' })

  expect(missingParts).toEqual([
    { part: '青', problem: expect.stringContaining('kind of curves') },
  ])
})

it('warns when another master has a different structure', async () => {
  const drawInBold = (bars: Bar[]) => {
    const filled = glyph('晴', [])
    const { regular } = glyph('晴', bars).layers!
    filled.layers!.bold = {
      ...regular!,
      id: 'bold',
      associatedMasterId: 'bold',
    }
    addGlyphs(filled)
  }
  useStore.setState((state) => ({
    activeMasterId: 'regular',
    fontData: {
      ...state.fontData!,
      sources: {
        regular: { id: 'regular', name: 'Regular', location: {} },
        bold: { id: 'bold', name: 'Bold', location: {} },
      } as unknown as FontData['sources'],
    },
  }))

  drawInBold([...ladder(60, 390, 3), ...ladder(470, 940, 2)])
  expect((await draft({ character: '晴' })).warning).toBeUndefined()

  drawInBold(ladder(60, 390, 3))
  const report = await draft({ character: '晴' })
  expect(report.warning).toContain('interpolated')
  expect(report.canBeSaved).toBe(true)
})

it('says when it only guessed where the parts go', async () => {
  const guessed = await draft({ character: '朋' })
  expect(guessed.canBeSaved).toBe(true)
  expect(guessed.warning).toContain('rough guess')
  expect((await draft({ character: '晴' })).warning).toBeUndefined()
})

it('measures where the parts of a drawn character are', async () => {
  const partsOf = async (character: string) => {
    const { content } = await runAssistantTool('get_glyph', {
      glyph: character,
    })
    return JSON.parse((content.at(-1) as { text: string }).text).parts
  }
  const bounds = getPathsBounds(pathsOf('明')!)!
  const [left, right] = await partsOf('明')
  expect(left).toMatchObject({ part: '日', box: { xMin: bounds.xMin } })
  expect(right).toMatchObject({ part: '月', box: { xMax: bounds.xMax } })
  expect(left.isGuess).toBeUndefined()
  expect((await partsOf('晴'))[0].isGuess).toBe(true)
})

const edit = (request: Record<string, unknown>) =>
  ask('edit_draft', { character: '晴', ...request })

const boxesOf = ({ pieces }: { pieces: Array<{ box: number[] }> }) =>
  pieces.map(({ box }) => box)

it('repairs single strokes of a draft and saves the result', async () => {
  await draft({ character: '晴' })
  const before = await edit({})
  const count = before.pieces.length

  const after = await edit({
    edits: [
      { piece: 1, move: { x: 0, y: 10 } },
      { piece: 2, remove: true },
      {
        from: '明',
        pieces: [3],
        box: { xMin: 0, yMin: 0, xMax: 90, yMax: 40 },
      },
    ],
  })

  expect(after).toMatchObject({ pieces: { length: count } })
  const [first] = boxesOf(before)
  expect(boxesOf(after)[0]).toEqual([
    first![0],
    first![1]! + 10,
    first![2],
    first![3]! + 10,
  ])
  expect(boxesOf(after).at(-1)).toEqual([0, 0, 90, 40])
  expect(after.canBeSaved).toBe(true)
  await ask('save_glyphs', { characters: ['晴'] })
  expect(pathsOf('晴')).toHaveLength(count)
})

it('changes a saved draft that is no longer in memory', async () => {
  await draft({ character: '晴' })
  await ask('save_glyphs', { characters: ['晴'] })
  useStore.setState({ projectId: `project-${Math.random()}` })

  const count = pathsOf('晴')!.length
  const { pieces } = await edit({ edits: [{ piece: 1, remove: true }] })

  expect(pieces).toHaveLength(count - 1)
  await ask('save_glyphs', { characters: ['晴'] })
  expect(pathsOf('晴')).toHaveLength(count - 1)
})

it('does not touch what the user has drawn', async () => {
  expect((await ask('edit_draft', { character: '明' })).error).toContain(
    'There is no draft'
  )
})

it('leaves the draft alone when an edit cannot be done', async () => {
  await draft({ character: '晴' })
  const before = await edit({})
  for (const [request, problem] of [
    [{ piece: 99, remove: true }, 'a number from 1 to'],
    [{ piece: 1 }, 'Say what to do'],
    [{ piece: 1, move: { x: 'far', y: 0 } }, 'needs x and y'],
    [{ piece: 1, points: [{ point: 9, x: 0, y: 0 }] }, 'from 1 to 4'],
    [
      {
        piece: 1,
        points: [
          { point: 2, x: -500, y: 0 },
          { point: 3, x: -500, y: 800 },
        ],
      },
      'Nothing was changed',
    ],
    [
      {
        piece: 1,
        cut: [
          { x: 0, y: 2000 },
          { x: 900, y: 2000 },
        ],
      },
      'start and end outside',
    ],
    [{ from: '晴', pieces: [1] }, 'not drawn'],
    [{ from: '明', pieces: [1], piece: 1 }, 'adds strokes'],
    [{ piece: 1, move: { x: 0, y: 1e12 } }, 'too far from the glyph'],
    [
      {
        piece: 1,
        remove: true,
        cut: [
          { x: 0, y: 0 },
          { x: 900, y: 0 },
        ],
      },
      'in a call of its own',
    ],
    [{ from: '明', pieces: [99] }, 'only the pieces 1 to'],
  ] as const) {
    expect((await edit({ edits: [request] })).error).toContain(problem)
  }
  expect((await edit({})).pieces).toEqual(before.pieces)
})

it('says that building a draft again drops the edits', async () => {
  await draft({ character: '晴' })
  await edit({ edits: [{ piece: 1, move: { x: 5, y: 0 } }] })
  const again = await draft({
    character: '晴',
    parts: [{ part: '日', weight: 1.2 }],
  })
  expect(again.warning).toContain('edit_draft are gone')
  expect(again.parts[0].strokes[0]).toBe(72)
})

it('takes a part by its pieces from any character', async () => {
  addGlyphs(glyph('曜', [...ladder(60, 390, 3), ...ladder(470, 940, 6)]))
  const box = { xMin: 40, yMin: -200, xMax: 370, yMax: 800 }
  const request = { part: '日', from: '曜', box }
  const refused = await draft({ character: '晴', parts: [request] })
  expect(refused.missingParts[0].problem).toContain('"pieces"')

  const { parts, canBeSaved } = await draft({
    character: '晴',
    parts: [{ ...request, pieces: [1, 2, 3, 4, 5] }],
  })

  expect(canBeSaved).toBe(true)
  expect(
    parts.find(({ part }: { part: string }) => part === '日')
  ).toMatchObject({
    from: '曜',
    box,
  })
})

it('keeps strokes apart that are added twice', async () => {
  await draft({ character: '晴' })
  const { pieces } = await edit({})
  const again = { from: '明', pieces: [1] }

  const after = await edit({ edits: [again, again] })

  expect(after.pieces).toHaveLength(pieces.length + 2)
  const removed = await edit({
    edits: [{ piece: after.pieces.length, remove: true }],
  })
  expect(removed.pieces).toHaveLength(pieces.length + 1)
})

it('does not let two calls at once undo each other', async () => {
  await draft({ character: '晴' })
  const { pieces } = await edit({})

  const answers = await Promise.all([
    edit({ edits: [{ piece: 1, remove: true }] }),
    edit({ edits: [{ piece: 2, remove: true }] }),
  ])

  expect(answers.filter(({ error }) => error)).toMatchObject([
    { error: expect.stringContaining('at the same time') },
  ])
  expect((await edit({})).pieces).toHaveLength(pieces.length - 1)
})

it('keeps nothing when the answer cannot be given', async () => {
  await draft({ character: '晴' })
  const { pieces } = await edit({})
  drawGlyphSheet.mockRejectedValueOnce(new Error('No picture.'))

  expect(
    (await edit({ edits: [{ piece: 1, remove: true }] })).error
  ).toBeDefined()

  const after = await edit({ showPoints: [null] })
  expect(after.pieces).toEqual(pieces)
})

it('does not take open outlines', async () => {
  const source = glyph('曜', ladder(60, 390, 3))
  Object.assign(source.layers!.regular!.paths[0]!, { closed: false })
  addGlyphs(source)
  await draft({ character: '晴' })

  expect(
    (await edit({ edits: [{ from: '曜', pieces: [1] }] })).error
  ).toContain('open outlines')
})

it('drops the identifiers of copied outlines', async () => {
  const source = glyph('曜', ladder(60, 390, 3))
  Object.assign(source.layers!.regular!.paths[0]!, { identifier: 'mine' })
  addGlyphs(source)
  await draft({ character: '晴' })
  await edit({ edits: [{ from: '曜', pieces: [1] }] })
  await ask('save_glyphs', { characters: ['晴'] })

  expect(pathsOf('晴')!.map(({ identifier }) => identifier)).not.toContain(
    'mine'
  )
})

it('puts parts where they belong when both are taken by their pieces', async () => {
  const { parts } = await draft({
    character: '晴',
    parts: [
      { part: '日', from: '明', pieces: [6, 7, 8, 9] },
      { part: '青', from: '明', pieces: [1, 2, 3, 4, 5] },
    ],
  })
  const boxOf = (name: string) =>
    parts.find(({ part }: { part: string }) => part === name).box

  expect(boxOf('日').xMax).toBeLessThan(boxOf('青').xMax)
  expect(boxOf('日').xMin).toBeLessThan(boxOf('青').xMin)
})
