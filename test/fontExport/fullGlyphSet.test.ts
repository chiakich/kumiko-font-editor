import { loadPyodide } from 'pyodide'
import { expect, it, vi } from 'vitest'
import type { GlyphData } from '@/domain'
import { withoutGlyphNames } from '@/lib/fontFormats/cidKeyedFont'
import { readFontTables } from '@/lib/fontFormats/cmapTable'
import {
  buildExportSfntBuffer,
  exportGlyphListAsBinary,
  importBinaryFontFile,
} from '@/lib/fontFormats/fontBinaryFormat'
import { FONTTOOLS_COMPILER_PYTHON } from '@/lib/openTypeFeatures/fontToolsCompilerPython'
import { GLYPH_NAMES_TABLE } from '@/lib/openTypeFeatures/glyphNamesTable'
import { getGlyphCatalog } from '@/lib/openTypeFeatures/harfbuzzGlyphCatalog'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'

vi.setConfig({ testTimeout: 300_000 })

const FULL = 0xffff
const LAST = `g${FULL - 1}`

const makeGlyph = (index: number): GlyphData => {
  const id = index === 0 ? '.notdef' : `g${index}`
  const size = 100 + (index % 700)
  return {
    id,
    name: id,
    unicodes:
      index > 0 && index < 0x5000
        ? [(0x4e00 + index).toString(16).toUpperCase()]
        : [],
    activeLayerId: 'L',
    layerOrder: ['L'],
    layers: {
      L: {
        id: 'L',
        name: 'L',
        type: 'master',
        paths: [
          {
            id: 'p',
            closed: true,
            nodes: [
              [0, 0],
              [size, 0],
              [size, size],
            ].map(([x, y], node) => ({
              id: `n${node}`,
              kind: 'oncurve' as const,
              segmentType: 'line' as const,
              x,
              y,
            })),
          },
        ],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { lsb: 0, rsb: 0, width: 200 + (index % 900) },
      },
    },
  } as GlyphData
}

const glyphs = Array.from({ length: FULL }, (_, index) => makeGlyph(index))
const fontData = { unitsPerEm: 1000 }

it('writes as many glyphs as a font can have', async () => {
  const font = buildExportSfntBuffer({ fontData, glyphs })
  const finished = withoutGlyphNames(font)
  expect(readFontTables(finished).has(GLYPH_NAMES_TABLE)).toBe(false)

  const view = (tag: string) => {
    const bytes = readFontTables(finished).get(tag)!
    return new DataView(bytes.buffer, bytes.byteOffset)
  }
  const bounds = [36, 38, 40, 42].map((at) => view('head').getInt16(at))
  expect(bounds).toEqual([0, 0, 799, 799])
  expect(view('hhea').getUint16(10)).toBe(1099)
  expect(view('OS/2').getInt16(2)).toBeGreaterThan(600)
  expect(view('OS/2').getUint16(74)).toBe(799)

  const { fontData: read } = await importBinaryFontFile(
    new File([finished], 'full.otf')
  )
  expect(read.glyphOrder).toHaveLength(FULL)
  for (const index of [0, 1, 0x4fff, 64_999, 65_000, FULL - 1]) {
    const layer = read.glyphs[read.glyphOrder![index]].layers!['public.default']
    const expected = glyphs[index].layers!.L
    expect(layer.metrics.width).toBe(expected.metrics.width)
    expect(layer.paths[0].nodes.map(({ x, y }) => [x, y])).toEqual(
      expected.paths[0].nodes.map(({ x, y }) => [x, y])
    )
  }

  // Features name glyphs that the outline table has no names for.
  const pyodide = await loadPyodide()
  await pyodide.loadPackage('fonttools')
  pyodide.runPython(FONTTOOLS_COMPILER_PYTHON)
  pyodide.FS.writeFile('/tmp/full.otf', new Uint8Array(font))
  pyodide.FS.writeFile(
    '/tmp/full.fea',
    `feature ss01 { sub g1 by ${LAST}; } ss01;`
  )
  pyodide.runPython(
    `result = kumiko_compile_fea('/tmp/full.otf', '/tmp/full.fea', '/tmp/out.otf', ['GSUB'])
assert result['ok'], result['rawCompilerOutput']
top = TTFont('/tmp/out.otf')['CFF '].cff.topDictIndex[0]
assert top.ROS == ('Adobe', 'Identity', 0)
assert len(top.CharStrings) == ${FULL}
assert top.charset[-1] == 'cid${FULL - 1}'`
  )
  const compiled = new Uint8Array(
    pyodide.FS.readFile('/tmp/out.otf') as Uint8Array
  ).buffer
  const shaped = await shapeTextWithHarfBuzz(compiled, '\u4e01', {
    features: ['+ss01'],
    includeGlyphShapes: true,
  })
  expect(shaped.glyphs[0]).toMatchObject({
    glyphId: FULL - 1,
    glyphName: LAST,
    xAdvance: 200 + ((FULL - 1) % 900),
  })
  expect((await getGlyphCatalog(compiled)).get(LAST)!.glyphId).toBe(FULL - 1)
})

it('exports no table of its own', async () => {
  const blob = await exportGlyphListAsBinary({
    fontData,
    glyphs: glyphs.slice(0, 64_600),
    format: 'otf',
  })
  const tables = readFontTables(await blob.arrayBuffer())
  expect(tables.has('CFF ')).toBe(true)
  expect(tables.has(GLYPH_NAMES_TABLE)).toBe(false)
})

it('says so when there are more glyphs than a font can have', () => {
  expect(() =>
    buildExportSfntBuffer({ fontData, glyphs: [...glyphs, makeGlyph(FULL)] })
  ).toThrow('65,535')
})
