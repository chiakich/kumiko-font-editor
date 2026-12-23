import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData, GlyphData } from '@/domain'

const drawGlyphSheet = vi.hoisted(() => vi.fn(async () => 'cGljdHVyZQ=='))
vi.mock(import('@/features/common/assistant/drawGlyphSheet'), async (load) => ({
  ...(await load()),
  drawGlyphSheet: drawGlyphSheet as never,
}))

import { runAssistantTool } from '@/features/common/assistant/assistantTools'
import { useStore } from '@/store'

const node = (id: string, x: number, y: number) => ({
  id,
  x,
  y,
  kind: 'oncurve' as const,
  segmentType: 'line' as const,
})

const glyph = (id: string, unicode: string, isDrawn: boolean): GlyphData =>
  ({
    id,
    name: id,
    unicodes: [unicode],
    activeLayerId: 'regular',
    layerOrder: ['regular'],
    layers: {
      regular: {
        id: 'regular',
        name: 'Regular',
        type: 'master',
        metrics: { width: 1000, lsb: 0, rsb: 0 },
        componentRefs: [],
        anchors: [],
        guidelines: [],
        paths: isDrawn
          ? [
              {
                id: 'p0',
                closed: true,
                nodes: [
                  node('a', 100, 0),
                  node('b', 900, 0),
                  node('c', 500, 700),
                ],
              },
            ]
          : [],
      },
    },
  }) as unknown as GlyphData

const open = (glyphs: GlyphData[]) =>
  useStore.setState({
    projectId: 'project',
    projectTitle: '測試',
    fontData: {
      unitsPerEm: 1000,
      glyphs: Object.fromEntries(glyphs.map((entry) => [entry.id, entry])),
    } as unknown as FontData,
  })

const ask = async (name: string, args = {}) => {
  const { content, isError } = await runAssistantTool(name, args)
  return {
    content,
    isError,
    text: content
      .map((part) => ('text' in part ? part.text : part.data))
      .join('\n'),
  }
}

beforeEach(() => {
  drawGlyphSheet.mockClear()
  open([
    glyph('uni5C71', '5C71', true),
    glyph('uni5DDD', '5DDD', false),
    glyph('u20BB7', '20BB7', true),
  ])
})

it('asks for a project when none is open', async () => {
  useStore.setState({ projectId: null, fontData: null })

  const { isError, text } = await ask('get_project')

  expect(isError).toBe(true)
  expect(text).toContain('No font project is open')
})

it('tells drawn, empty and missing characters apart', async () => {
  const { text } = await ask('check_characters', { text: '山川 𠮷海山' })

  expect(JSON.parse(text)).toEqual({
    drawn: '山𠮷',
    empty: '川',
    missing: '海',
  })
})

it('finds a glyph by character or name and gives its outlines', async () => {
  for (const name of ['山', 'uni5C71']) {
    const result = JSON.parse((await ask('get_glyph', { glyph: name })).text)
    expect(result).toMatchObject({
      glyph: 'uni5C71',
      character: '山',
      status: 'drawn',
      layer: 'regular',
      bounds: { xMin: 100, yMin: 0, xMax: 900, yMax: 700 },
    })
    expect(result.contours[0].d).toContain('M')
  }
})

it('passes on the comments that are still open', async () => {
  const mountain = glyph('uni5C71', '5C71', true)
  const comment = { x: 120, y: 700, masterId: 'regular' }
  open([
    {
      ...mountain,
      comments: [
        { ...comment, id: 'b', text: '已改', done: true },
        {
          ...comment,
          id: 'a',
          text: '這裡太細',
          author: '小明',
          replies: [{ id: 'r', text: '左邊也是' }],
        },
      ],
    },
  ])
  const { text } = await ask('get_glyph', { glyph: '山' })
  expect(JSON.parse(text).openComments).toEqual([
    {
      x: 120,
      y: 700,
      layer: 'regular',
      text: '這裡太細',
      replies: ['左邊也是'],
    },
  ])
})

it('says so when a glyph is empty', async () => {
  const result = JSON.parse((await ask('get_glyph', { glyph: '川' })).text)

  expect(result).toMatchObject({ status: 'empty', contours: [] })
})

it('shows the glyphs that exist and names the others', async () => {
  const { content, isError } = await ask('view_glyphs', {
    glyphs: ['山', '海'],
  })

  expect(isError).toBeUndefined()
  expect(content[0]).toEqual({
    type: 'image',
    mimeType: 'image/png',
    data: 'cGljdHVyZQ==',
  })
  expect(content[1]).toMatchObject({ text: 'Not in the font: 海' })
  expect(drawGlyphSheet).toHaveBeenCalledOnce()
})

it('numbers the pieces of a glyph when asked', async () => {
  await ask('view_glyphs', { glyphs: ['山'] })
  await ask('view_glyphs', { glyphs: ['山'], pieces: true })

  const marksOf = (call: number) =>
    (
      drawGlyphSheet.mock.calls as unknown as [
        [{ marks?: Array<{ text: string }> }[]],
      ]
    )[call]![0][0]!.marks
  expect(marksOf(0)).toBeUndefined()
  expect(marksOf(1)).toMatchObject([{ text: '1', kind: 'piece' }])
})

it('fails for a glyph, layer or tool that does not exist', async () => {
  expect((await ask('view_glyphs', { glyphs: ['海'] })).isError).toBe(true)
  expect((await ask('get_glyph', { glyph: '山', layer: 'x' })).isError).toBe(
    true
  )
  expect((await ask('toString')).isError).toBe(true)
})

it('says of each master whether it is drawn', async () => {
  const mountain = glyph('uni5C71', '5C71', true)
  const { regular } = mountain.layers!
  mountain.layers = {
    regular: regular!,
    bold: { ...regular!, id: 'bold', paths: [] },
  }
  open([{ ...mountain, activeLayerId: 'bold' }])

  const statusOf = async (layer: string) =>
    JSON.parse((await ask('get_glyph', { glyph: '山', layer })).text).status
  expect(await statusOf('regular')).toBe('drawn')
  expect(await statusOf('bold')).toBe('empty')
  const { text } = await ask('check_characters', { text: '山' })
  expect(JSON.parse(text).drawn).toBe('山')
})

it('draws components that were added after the last save', async () => {
  const base = glyph('uni5C71', '5C71', true)
  const composed = glyph('uni5DDD', '5DDD', false)
  composed.componentGlyphIds = []
  composed.layers!.regular!.componentRefs = [
    {
      id: 'c0',
      glyphId: 'uni5C71',
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    },
  ] as never
  open([base, composed])

  await ask('view_glyphs', { glyphs: ['川'] })

  const [[sheet]] = drawGlyphSheet.mock.calls as unknown as [
    [{ shapes: unknown[] }[]],
  ]
  expect(sheet[0]!.shapes).toHaveLength(1)
})
