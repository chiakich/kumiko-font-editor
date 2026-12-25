import 'fake-indexeddb/auto'

import { unzipSync, strFromU8 } from 'fflate'
import { expect, it } from 'vitest'
import type { FontData } from '@/domain'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import { serializeCanonicalGlyphsProjectToBlob } from '@/lib/fontFormats/canonicalGlyphsExport'
import type { GlyphsDocument } from '@/lib/fontFormats/glyphsDocument'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import { materializeGlyphsPackage } from '@/lib/fontFormats/glyphsPackageMaterialize'
import {
  loadKumikoGlyphRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import { exportCanonicalFontDataAsUfoZip } from '../fontRoundTrip/canonicalUfoExportTestUtils'
import { makeFont, makeGlyph } from './verticalTestFont'

const GLYPHS = `glyphs = (
{ glyphname = A; layers = (
{ layerId = "m-1"; vertOrigin = 30; vertWidth = 1100; width = 1000; },
{ layerId = "m-2"; vertOrigin = 40; width = 1000; } ); },
{ glyphname = B; layers = (
{ layerId = "m-1"; width = 1000; },
{ layerId = "m-2"; width = 1000; } ); }
);
unitsPerEm = 1000;`
const FILES = {
  2: `{ familyName = T; fontMaster = (
{ ascender = 880; descender = -120; id = "m-1"; weightValue = 17; },
{ ascender = 900; descender = -120; id = "m-2"; weightValue = 90; }
);
${GLYPHS} }`,
  3: `{ .formatVersion = 3; axes = ( { name = Weight; tag = wght; } ); familyName = T;
fontMaster = (
{ axesValues = ( 17 ); id = "m-1"; metricValues = ( { pos = 880; }, { pos = -120; } ); name = L; },
{ axesValues = ( 90 ); id = "m-2"; metricValues = ( { pos = 900; }, { pos = -120; } ); name = B; }
);
metrics = ( { type = ascender; }, { type = descender; } );
${GLYPHS} }`,
}

const rewrite = async (
  version: 2 | 3,
  id: string,
  edit?: (fontData: FontData) => void,
  formatVersion = version,
  text = FILES[version]
) => {
  const project = await importGlyphsFile(new File([text], 'T.glyphs'))
  edit?.(project.fontData)
  await saveProjectDraft({ id, title: id, lastModified: 1, ...project })
  return writeStored(id, formatVersion)
}

const writeStored = async (projectId: string, formatVersion: 2 | 3) => {
  const { blob } = await serializeCanonicalGlyphsProjectToBlob({
    projectId,
    formatVersion,
  })
  const document = parseOpenStep(await blob.text()) as GlyphsDocument
  return document.glyphs!.map((glyph) =>
    (glyph.layers as Array<Record<string, unknown>>).map(
      ({ vertOrigin, vertWidth }) => ({ vertOrigin, vertWidth })
    )
  )
}
const NONE = { vertOrigin: undefined, vertWidth: undefined }

it.each([2, 3] as const)('reads a Glyphs %i column', async (version) => {
  const { fontData } = await importGlyphsFile(
    new File([FILES[version]], 'T.glyphs')
  )
  const read = (id: string) =>
    ['m-1', 'm-2'].map(
      (master) => fontData.glyphs[id].layers![master].verticalMetrics
    )
  expect(read('A')).toEqual([{ height: 1100, origin: 850 }, { origin: 860 }])
  expect(read('B')).toEqual([undefined, undefined])
})

it.each([
  [2, 2],
  [3, 3],
  [2, 3],
  [3, 2],
] as const)('writes Glyphs %i as %i', async (version, formatVersion) => {
  const id = `${version}-${formatVersion}`
  expect(await rewrite(version, id, undefined, formatVersion)).toEqual([
    [
      { vertOrigin: 30, vertWidth: 1100 },
      { vertOrigin: 40, vertWidth: undefined },
    ],
    [NONE, NONE],
  ])
})

it.each([2, 3] as const)('writes edits to Glyphs %i', async (version) => {
  const edited = await rewrite(version, `edit-${version}`, ({ glyphs }) => {
    glyphs.A.layers!['m-1'].verticalMetrics = { height: 1100, origin: 800 }
    glyphs.B.layers!['m-2'].verticalMetrics = { height: 950, origin: 870 }
  })
  expect(edited).toEqual([
    [
      { vertOrigin: 80, vertWidth: 1100 },
      { vertOrigin: 40, vertWidth: undefined },
    ],
    [NONE, { vertOrigin: 30, vertWidth: 950 }],
  ])
})

it('follows a typographic ascender that is set in Kumiko', async () => {
  const [[light, bold]] = await rewrite(3, 'typo-set', ({ fontInfo }) => {
    fontInfo!.customData = {
      ...fontInfo!.customData,
      openTypeOS2TypoAscender: 870,
    }
  })
  expect(light.vertOrigin).toBe(20)
  expect(bold.vertOrigin).toBe(10)
})

// glyphsLib counts from the typographic ascender of the master, if it has one.
const withTypoAscender = (version: 2 | 3, value: string) =>
  FILES[version].replace(
    'id = "m-1";',
    `customParameters = ( { name = typoAscender; value = ${value}; } ); id = "m-1";`
  )

it.each([2, 3] as const)(
  'counts from the typographic ascender in Glyphs %i',
  async (version) => {
    const text = withTypoAscender(version, '860')
    const { fontData } = await importGlyphsFile(new File([text], 'T.glyphs'))
    const { layers } = fontData.glyphs.A
    expect(layers!['m-1'].verticalMetrics).toEqual({
      height: 1100,
      origin: 830,
    })
    expect(layers!['m-2'].verticalMetrics).toEqual({ origin: 860 })
    const edited = await rewrite(
      version,
      `typo-${version}`,
      ({ glyphs }) => {
        glyphs.B.layers!['m-1'].verticalMetrics = { origin: 800 }
      },
      version,
      text
    )
    expect(edited).toEqual([
      [
        { vertOrigin: 30, vertWidth: 1100 },
        { vertOrigin: 40, vertWidth: undefined },
      ],
      [{ vertOrigin: 60, vertWidth: undefined }, NONE],
    ])
  }
)

it.each([
  [2, 2],
  [2, 3],
  [3, 3],
] as const)('keeps decimals of Glyphs %i as %i', async (version, format) => {
  const text = FILES[version]
    .replace('vertOrigin = 30', 'vertOrigin = 100.1')
    .replace('vertOrigin = 40', 'vertOrigin = 33.33333')
  const id = `decimal-${version}-${format}`
  const [layers] = await rewrite(version, id, undefined, format, text)
  expect(layers.map(({ vertOrigin }) => vertOrigin)).toEqual([100.1, 33.33333])

  const written = []
  for await (const file of materializeGlyphsPackage({ projectId: id })) {
    if (file.path.endsWith('/A_.glyph')) written.push(file.text)
  }
  expect(written).toHaveLength(1)
  expect(written[0]).toMatch(/vertOrigin = "?100\.1"?;/)
  expect(written[0]).toMatch(/vertOrigin = "?33\.33333"?;/)

  const [edited] = await rewrite(
    version,
    `${id}-edit`,
    ({ glyphs }) => {
      glyphs.A.layers!['m-1'].verticalMetrics!.origin! += 1
    },
    format,
    text
  )
  expect(edited[0].vertOrigin).toBe(99.1)
})

it('reads what an older version only kept', async () => {
  const text = withTypoAscender(3, '"860"')
  const id = 'older'
  const project = await importGlyphsFile(new File([text], 'T.glyphs'))
  for (const glyph of Object.values(project.fontData.glyphs)) {
    for (const layer of Object.values(glyph.layers!)) {
      delete layer.verticalMetrics
    }
  }
  await saveProjectDraft({ id, title: id, lastModified: 1, ...project })
  const load = async (glyphId: string) =>
    (await loadKumikoGlyphRecord(makeKumikoGlyphKey(id, glyphId)))!
  const A = await load('A')
  expect(
    ['m-1', 'm-2'].map((master) => A.layers[master].verticalMetrics)
  ).toEqual([{ height: 1100, origin: 830 }, { origin: 860 }])
  expect((await load('B')).layers['m-1'].verticalMetrics).toBeUndefined()

  A.layers['m-1'].verticalMetrics!.origin = 820
  await saveKumikoGlyphRecord(A)
  expect((await load('A')).layers['m-1'].verticalMetrics!.origin).toBe(820)
  expect(await writeStored(id, 3)).toEqual([
    [
      { vertOrigin: 40, vertWidth: 1100 },
      { vertOrigin: 40, vertWidth: undefined },
    ],
    [NONE, NONE],
  ])
})

it('writes an edited origin over the one of the UFO', async () => {
  const glyph = makeGlyph('A', [0, 0, 100, 100], {
    character: 'A',
    ufoOrigin: 650,
    vertical: { height: 900, origin: 820 },
  })
  const zip = await exportCanonicalFontDataAsUfoZip({
    fontData: makeFont([glyph]),
    projectId: 'ufo',
    projectTitle: 'ufo',
  })
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  const glif = strFromU8(
    files[Object.keys(files).find((name) => name.endsWith('A_.glif'))!]
  )
  expect(glif).toMatch(/<advance[^>]*height="900"/)
  expect(glif).toMatch(/public\.verticalOrigin<\/key>\s*<(integer|real)>820</)
})
