import 'fake-indexeddb/auto'

import { unzipSync, strFromU8 } from 'fflate'
import { expect, it } from 'vitest'
import type { FontData } from '@/domain'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import { serializeCanonicalGlyphsProjectToBlob } from '@/lib/fontFormats/canonicalGlyphsExport'
import type { GlyphsDocument } from '@/lib/fontFormats/glyphsDocument'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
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
  formatVersion = version
) => {
  const project = await importGlyphsFile(new File([FILES[version]], 'T.glyphs'))
  edit?.(project.fontData)
  await saveProjectDraft({ id, title: id, lastModified: 1, ...project })
  const { blob } = await serializeCanonicalGlyphsProjectToBlob({
    projectId: id,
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
