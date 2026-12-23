import { expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { toCidKeyedFont } from '@/lib/fontFormats/cidKeyedFont'
import { readFontTables, replaceFontTables } from '@/lib/fontFormats/cmapTable'
import {
  buildExportSfntBuffer,
  exportGlyphListAsBinary,
  importBinaryFontFile,
} from '@/lib/fontFormats/fontBinaryFormat'

const makeGlyph = (id: string, size: number, unicode?: string): GlyphData => ({
  id,
  name: id,
  unicodes: unicode ? [unicode] : [],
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
      metrics: { lsb: 0, rsb: 0, width: 1000 },
    },
  },
})

const names = ['.notdef', 'one', 'two']
const glyphs = [
  makeGlyph('.notdef', 100),
  makeGlyph('one', 300, '4E00'),
  makeGlyph('two', 500, '4E8C'),
]

// What a subsetter writes: every CID on its own instead of one range.
const makeSubsetFont = (cids: [number, number]) => {
  const font = toCidKeyedFont(
    buildExportSfntBuffer({ fontData: { unitsPerEm: 1000 }, glyphs }),
    names
  )
  const cff = readFontTables(font).get('CFF ')!.slice()
  const range = [2, 0, 1, 0, 1]
  const starts = [...cff.keys()].filter((at) =>
    range.every((byte, offset) => cff[at + offset] === byte)
  )
  expect(starts).toHaveLength(1)
  cff.set([0, ...cids.flatMap((cid) => [cid >> 8, cid & 0xff])], starts[0])
  return replaceFontTables(font, { 'CFF ': cff })
}

it('imports a font that lists its CIDs one by one', async () => {
  const { fontData } = await importBinaryFontFile(
    new File([makeSubsetFont([940, 12345])], 'subset.otf')
  )

  expect(fontData.glyphOrder).toEqual(['.notdef', 'cid00940', 'cid12345'])
  expect(fontData.glyphs.cid00940).toMatchObject({
    name: 'cid00940',
    unicodes: ['4E00'],
  })

  const again = await importBinaryFontFile(
    new File(
      [
        await exportGlyphListAsBinary({
          fontData,
          glyphs: fontData.glyphOrder!.map((id) => fontData.glyphs[id]!),
          format: 'otf',
        }),
      ],
      'again.otf'
    )
  )
  expect(again.fontData.glyphOrder).toEqual(fontData.glyphOrder)
  expect(again.fontData.glyphs.cid12345!.unicodes).toEqual(['4E8C'])
})
