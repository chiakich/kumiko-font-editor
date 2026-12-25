import 'fake-indexeddb/auto'

import opentype from 'opentype.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { FontData, GlyphData, PathData } from '@/domain'
import {
  exportCanonicalProjectAsBinary,
  exportCanonicalProjectAsVariableOtfs,
  exportCanonicalProjectInstanceAsBinary,
} from '@/lib/fontFormats/canonicalBinaryExport'
import { readFontTables } from '@/lib/fontFormats/cmapTable'
import { exportGlyphListAsBinary } from '@/lib/fontFormats/fontBinaryFormat'
import { unpackOutline } from '@/lib/overlaps/outlineBatch'
import * as unite from '@/lib/overlaps/uniteContours'
import { uniteGlyphs } from '@/lib/overlaps/uniteGlyphs'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import {
  loadKumikoGlyphRecords,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'

const { masters } = vi.hoisted(() => ({ masters: [] as ArrayBuffer[] }))
vi.mock('@/lib/fontFormats/variableFontExportWorkerClient', () => ({
  buildVariableFontWithFontTools: async (
    _: string,
    inputs: { fontBuffer: ArrayBuffer }[]
  ) => {
    masters.push(...inputs.map(({ fontBuffer }) => fontBuffer.slice(0)))
    return inputs[0]!.fontBuffer
  },
}))

afterEach(() => vi.restoreAllMocks())

const OVERLAP_MARK = 0x40

let ids = 0
const makePath = (
  points: number[][],
  closed = true,
  segmentType: 'line' | 'quadratic' = 'line'
): PathData => ({
  id: `p${(ids += 1)}`,
  closed,
  nodes: points.map(([x, y, isHandle]) => ({
    id: `n${(ids += 1)}`,
    x: x!,
    y: y!,
    ...(isHandle
      ? { kind: 'offcurve' as const }
      : { kind: 'oncurve' as const, segmentType }),
  })),
})

const box = (x: number, y: number, width: number, height: number) =>
  makePath([
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ])

const makeGlyph = (
  id: string,
  unicode: string,
  paths: PathData[],
  components: { glyphId: string; x: number; y: number }[] = []
): GlyphData =>
  ({
    id,
    name: id,
    unicodes: [unicode],
    activeLayerId: 'L',
    layerOrder: ['L'],
    layers: {
      L: {
        id: 'L',
        name: 'Regular',
        type: 'master',
        associatedMasterId: 'L',
        paths,
        componentRefs: components.map((component, index) => ({
          id: `c${index}`,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          ...component,
        })),
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 0 },
      },
    },
  }) as unknown as GlyphData

const cross = () => [box(100, 400, 800, 80), box(460, 0, 80, 800)]

const makeGlyphs = () => [
  makeGlyph('cross', '5341', cross()),
  makeGlyph('two', '4E8C', [box(100, 100, 800, 80), box(100, 600, 800, 80)]),
  makeGlyph('stroke', '4E28', [box(460, 0, 80, 800)]),
  // One part that crosses its own strokes and one that stands apart.
  makeGlyph(
    'crossed',
    '4E0A',
    [box(100, 400, 800, 80)],
    [{ glyphId: 'stroke', x: 0, y: 0 }]
  ),
  makeGlyph(
    'apart',
    '4E0B',
    [box(100, 900, 800, 80)],
    [{ glyphId: 'stroke', x: 0, y: 0 }]
  ),
]

const saveProject = async (id: string, fontData: Partial<FontData> = {}) => {
  const glyphs = makeGlyphs()
  await saveProjectDraft({
    id,
    title: 'Test',
    lastModified: 1,
    fontData: {
      glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
      glyphOrder: glyphs.map((glyph) => glyph.id),
      unitsPerEm: 1000,
      ...fontData,
    },
  })
}

const countContours = (buffer: ArrayBuffer) => {
  const font = opentype.parse(buffer)
  return Object.fromEntries(
    ['十', '二', '丨', '上', '下'].map((character) => [
      character,
      (font.charToGlyph(character).path as opentype.Path).commands.filter(
        ({ type }) => type === 'M'
      ).length,
    ])
  )
}

const listMarks = (font: ArrayBuffer) => {
  const tables = readFontTables(font)
  const glyf = tables.get('glyf')!
  const loca = tables.get('loca')!
  const offsets = new DataView(loca.buffer, loca.byteOffset)
  return Array.from({ length: loca.length / 4 - 1 }, (_, index) => {
    const start = offsets.getUint32(index * 4)
    if (offsets.getUint32(index * 4 + 4) === start) return false
    const glyph = new DataView(glyf.buffer, glyf.byteOffset + start)
    const contours = glyph.getInt16(0)
    return Boolean(glyph.getUint8(10 + contours * 2 + 2) & OVERLAP_MARK)
  })
}

it.each(['ttf', 'otf', 'woff'] as const)(
  'unites strokes and parts that overlap in %s',
  async (format) => {
    await saveProject(`static-${format}`)
    const onProgress = vi.fn()
    const onOverlapsKept = vi.fn()
    const blob = await exportCanonicalProjectAsBinary({
      projectId: `static-${format}`,
      format,
      onProgress,
      onOverlapsKept,
    })
    const buffer = await blob.arrayBuffer()
    expect(countContours(buffer)).toEqual({ 十: 1, 二: 2, 丨: 1, 上: 1, 下: 2 })
    expect(onProgress.mock.calls).toEqual([
      [{ completed: 0, total: 5 }],
      [{ completed: 5, total: 5 }],
      [null],
    ])
    expect(onOverlapsKept).not.toHaveBeenCalled()
    if (format === 'ttf') {
      expect(listMarks(buffer)).toEqual(Array(6).fill(false))
    }
  }
)

it('leaves the strokes of the project alone', async () => {
  await saveProject('kept')
  const load = () =>
    loadKumikoGlyphRecords([makeKumikoGlyphKey('kept', 'cross')])
  const before = await load()
  expect(before).toHaveLength(1)
  await exportCanonicalProjectAsBinary({ projectId: 'kept', format: 'ttf' })
  expect(await load()).toEqual(before)
})

it('unites instances but not the masters of variable fonts', async () => {
  const axis = {
    name: 'Weight',
    label: 'Weight',
    tag: 'wght',
    minValue: 0,
    defaultValue: 0,
    maxValue: 100,
  }
  await saveProject('variable', {
    axes: { axes: [axis], mappings: [] },
    sources: {
      L: { id: 'L', name: 'Light', location: { Weight: 0 } },
      B: { id: 'B', name: 'Bold', location: { Weight: 100 } },
    } as unknown as FontData['sources'],
    exportInstances: [
      { id: 'i', name: 'i', location: { Weight: 0 }, export: true },
    ],
  })
  const instance = await exportCanonicalProjectInstanceAsBinary({
    projectId: 'variable',
    format: 'otf',
    instanceId: 'i',
  })
  expect(countContours(await instance.arrayBuffer())['十']).toBe(1)
  await exportCanonicalProjectAsVariableOtfs({ projectId: 'variable' })
  expect(masters).toHaveLength(2)
  for (const master of masters) expect(countContours(master)['十']).toBe(2)
})

it('keeps the outline and marks it where uniting fails', async () => {
  await saveProject('failed')
  const { uniteContours } = unite
  vi.spyOn(unite, 'uniteContours').mockImplementation((contours) =>
    contours.length > 1 &&
    contours[0]!.length === 4 &&
    contours[1]![0]![1] === 0
      ? { status: 'failed' }
      : uniteContours(contours)
  )
  const onOverlapsKept = vi.fn()
  const input = { projectId: 'failed', onOverlapsKept }
  const ttf = await exportCanonicalProjectAsBinary({ ...input, format: 'ttf' })
  const buffer = await ttf.arrayBuffer()
  expect(countContours(buffer)['十']).toBe(2)
  // After .notdef, in the order of the project.
  expect(listMarks(buffer)).toEqual([false, true, false, false, true, true])
  expect(onOverlapsKept.mock.calls).toEqual([[['十', '上', '下']]])
})

it('writes the same file as before for glyphs without overlaps', async () => {
  const glyphs = [
    makeGlyph('two', '4E8C', [box(100, 100, 800, 80), box(100, 600, 800, 80)]),
    makeGlyph('drop', '4E36', [
      makePath(
        [
          [100, 0],
          [100, 500, 1],
          [400, 500, 1],
          [601, 500],
          [601, 0, 1],
        ],
        true,
        'quadratic'
      ),
    ]),
    // A line that was never closed, and one without any ink.
    makeGlyph('open', '4E3F', [
      makePath(
        [
          [0, 0],
          [100, 0],
          [100, 100],
        ],
        false
      ),
      makePath(
        [
          [300, 0],
          [400, 0],
        ],
        false
      ),
    ]),
  ]
  const fontData = { unitsPerEm: 1000 }
  for (const format of ['ttf', 'otf'] as const) {
    const input = { fontData, glyphs, format }
    const outlines = await uniteGlyphs(glyphs.slice(0, 2), {
      unitsPerEm: 1000,
      hasTrueTypeOutlines: format === 'ttf',
    })
    expect(outlines.united.size + outlines.overlappingIds.size).toBe(0)
    const [plain, checked] = await Promise.all([
      exportGlyphListAsBinary(input),
      exportGlyphListAsBinary({ ...input, outlines }),
    ])
    expect(new Uint8Array(await checked.arrayBuffer())).toEqual(
      new Uint8Array(await plain.arrayBuffer())
    )
  }
})

it('closes unfinished lines as the file does', async () => {
  const open = makePath(
    [
      [0, 0],
      [600, 0],
      [600, 300],
    ],
    false
  )
  const glyph = makeGlyph('open', '4E3F', [open, box(300, -100, 50, 400)])
  for (const hasTrueTypeOutlines of [false, true]) {
    const { united } = await uniteGlyphs([glyph], {
      unitsPerEm: 1000,
      hasTrueTypeOutlines,
    })
    const commands = unpackOutline(united.get('open')!)
    expect(commands.filter(({ type }) => type === 'M')).toHaveLength(1)
    expect(commands).toContainEqual({ type: 'L', x: 600, y: 300 })
  }
})

it('keeps curves of parts at fractions of a unit from drifting', async () => {
  const wave = makePath([
    [0.4, 0],
    [600.4, 0],
    [600.4, 300],
  ])
  wave.nodes.push(
    ...[
      [400.4, 300.4, 1],
      [200.4, 300.4, 1],
    ].map(([x, y], index) => ({
      id: `w${index}`,
      x: x!,
      y: y!,
      kind: 'offcurve' as const,
    }))
  )
  wave.nodes[0] = { ...wave.nodes[0]!, segmentType: 'cubic' } as never
  const blob = await exportGlyphListAsBinary({
    fontData: { unitsPerEm: 1000 },
    glyphs: [makeGlyph('wave', '4E3F', [wave])],
    format: 'otf',
  })
  const font = opentype.parse(await blob.arrayBuffer())
  const curve = (font.charToGlyph('丿').path as opentype.Path).commands.find(
    ({ type }) => type === 'C'
  )
  expect(curve).toEqual({
    type: 'C',
    x1: 400,
    y1: 300,
    x2: 200,
    y2: 300,
    x: 0,
    y: 0,
  })
})
