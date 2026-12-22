import 'fake-indexeddb/auto'
import { strFromU8, unzipSync } from 'fflate'
import fonteditorCore from 'fonteditor-core'
import { expect, it } from 'vitest'
import type { GlyphData, GlyphVerticalMetrics } from '@/domain'
import { readFontTables, unpackWoff } from '@/lib/fontFormats/cmapTable'
import {
  buildExportSfntBuffer,
  exportGlyphListAsBinary,
  importBinaryFontFile,
} from '@/lib/fontFormats/fontBinaryFormat'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'
import { exportCanonicalFontDataAsUfoZip } from '../fontRoundTrip/canonicalUfoExportTestUtils'

const makeGlyph = (
  id: string,
  character: string,
  [bottom, top]: [number, number],
  verticalMetrics?: GlyphVerticalMetrics,
  lib?: Record<string, unknown>
) =>
  ({
    id,
    name: id,
    unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
    activeLayerId: 'm',
    layerOrder: ['m'],
    layers: {
      m: {
        id: 'm',
        name: 'm',
        type: 'master',
        associatedMasterId: 'm',
        paths:
          bottom === top
            ? []
            : [
                {
                  id: 'p',
                  closed: true,
                  nodes: [
                    [0, bottom],
                    [900, bottom],
                    [900, top],
                  ].map(([x, y], index) => ({
                    id: `n${index}`,
                    kind: 'oncurve',
                    segmentType: 'line',
                    x,
                    y,
                  })),
                },
              ],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 100 },
        verticalMetrics,
        sourceData: lib && { ufo: { lib } },
      },
    },
  }) as GlyphData

const build = (glyphs: GlyphData[], ascender = 880, descender = -120) =>
  buildExportSfntBuffer({
    fontData: {
      unitsPerEm: 1000,
      lineMetricsHorizontalLayout: {
        ascender: { value: ascender },
        descender: { value: descender },
      },
    },
    glyphs,
  })

const setVertically = async (font: ArrayBuffer, text: string) => {
  const { glyphs } = await shapeTextWithHarfBuzz(font, text, {
    direction: 'ttb',
  })
  return glyphs.map(({ yAdvance, yOffset }) => [yAdvance, yOffset])
}

const GLYPHS = [
  makeGlyph('open', '「', [500, 850]),
  makeGlyph('comma', '、', [-100, 100]),
  makeGlyph('blank', '\u3000', [0, 0]),
  makeGlyph('half', '一', [300, 500], { height: 500, origin: 700 }),
  makeGlyph('ufo', '二', [300, 500], undefined, {
    'public.verticalOrigin': 650,
  }),
]

it('leaves glyphs where they were drawn in vertical text', async () => {
  const font = build(GLYPHS)
  expect(await setVertically(font, '「、\u3000一二')).toEqual([
    [-1000, -880],
    [-1000, -880],
    [-1000, -880],
    [-500, -700],
    [-1000, -650],
  ])
  const { fontData } = await importBinaryFontFile(new File([font], 'a.otf'))
  expect(
    ['open', 'blank', 'half', 'ufo'].map(
      (id) => fontData.glyphs[id].layers!['public.default'].verticalMetrics
    )
  ).toEqual([
    undefined,
    undefined,
    { height: 500, origin: 700 },
    { origin: 650 },
  ])
})

it('puts the em square in the middle of a higher line', async () => {
  expect(await setVertically(build(GLYPHS, 1160, -320), '「')).toEqual([
    [-1000, -920],
  ])
})

it('leaves vertical tables out of fonts that are never set vertically', () => {
  const tagsOf = (glyphs: GlyphData[]) => [
    ...readFontTables(build(glyphs)).keys(),
  ]
  expect(tagsOf([makeGlyph('A', 'A', [0, 700])])).not.toContain('vmtx')
  expect(tagsOf(GLYPHS)).toEqual(
    expect.arrayContaining(['vhea', 'vmtx', 'VORG'])
  )
})

it('reads every table of a WOFF file', async () => {
  const font = build(GLYPHS)
  const blob = await exportGlyphListAsBinary({
    fontData: { unitsPerEm: 1000 },
    glyphs: GLYPHS,
    format: 'woff',
  })
  const signature = new Uint8Array(await blob.arrayBuffer(), 4, 4)
  expect(new TextDecoder().decode(signature)).toBe('OTTO')
  // Files from before said TrueType.
  const woff = fonteditorCore.ttf2woff(font)
  expect(new Uint8Array(await unpackWoff(woff))).toEqual(new Uint8Array(font))
  const { fontData } = await importBinaryFontFile(new File([woff], 'a.woff'))
  expect(
    fontData.glyphs.half.layers!['public.default'].verticalMetrics
  ).toEqual({ height: 500, origin: 700 })
})

it('writes them to UFO files', async () => {
  const { fontData } = await importBinaryFontFile(
    new File([build(GLYPHS)], 'a.otf')
  )
  const blob = await exportCanonicalFontDataAsUfoZip({
    fontData,
    projectId: 'vertical',
    projectTitle: 'vertical',
  })
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  const textOf = (name: string) =>
    strFromU8(
      files[Object.keys(files).find((path) => path.endsWith(`/${name}.glif`))!]
    )
  expect(textOf('half')).toMatch(/<advance[^>]* height="500"/)
  expect(textOf('half')).toMatch(
    /<key>public.verticalOrigin<\/key>\s*<integer>700</
  )
  expect(textOf('open')).not.toContain('verticalOrigin')
})
