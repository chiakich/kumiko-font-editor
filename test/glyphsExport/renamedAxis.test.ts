import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { renameAxisKeys } from '@/font/renameAxes'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import {
  createBaseGlyphsDocument,
  serializeGlyphsFileToBlob,
} from '@/lib/fontFormats/glyphsExport'
import { useStore } from '@/store'

const layer = (id: string, more = '') =>
  `{ layerId = "${id}"; width = 500; ${more} }`

const makeFile = (isVersion3: boolean) => `{
${isVersion3 ? '".formatVersion" = 3; axes = ( { name = Weight; tag = wght; } );' : 'customParameters = ( { name = Axes; value = ( { Name = Weight; Tag = wght; } ); } );'}
familyName = T; unitsPerEm = 1000;
fontMaster = (
{ id = m01; name = Regular; ${isVersion3 ? 'axesValues = (100)' : 'weightValue = 100'}; },
{ id = m02; name = Bold; ${isVersion3 ? 'axesValues = (200)' : 'weightValue = 200'}; }
);
glyphs = ( { glyphname = A; layers = (
${layer('m01')}, ${layer('m02')},
${layer('bracket', `associatedMasterId = m01; name = ${isVersion3 ? 'bracket; attributes = { axisRules = ( { min = 150; } ); }' : '"Regular [150]"'};`)},
${layer('brace', `associatedMasterId = m01; name = ${isVersion3 ? 'brace; attributes = { coordinates = (170); }' : '"{170}"'};`)}
); } );
}`

it.each([2, 3] as const)(
  'keeps special layers in place in version %d after an axis is renamed',
  async (formatVersion) => {
    const read = async (text: string) => {
      const imported = await importGlyphsFile(new File([text], 'T.glyphs'))
      const { axes, sources, glyphs } = imported.fontData!
      const layers = Object.values(glyphs.A.layers!)
      return {
        imported,
        summary: {
          axes: axes!.axes.map(({ name }) => name),
          masters: Object.values(sources!).map(({ location }) => location),
          rules: layers.flatMap((item) => item.bracketAxisRules ?? []),
          places: layers.flatMap((item) => item.braceLocation ?? []),
        },
      }
    }
    const { imported, summary } = await read(makeFile(formatVersion === 3))
    expect(summary).toEqual({
      axes: ['Weight'],
      masters: [{ Weight: 100 }, { Weight: 200 }],
      rules: [{ Weight: { min: 150 } }],
      places: [{ Weight: 170 }],
    })

    useStore.getState().loadProjectState('p', 'T', imported.fontData!)
    const { axes, sources } = useStore.getState().fontData!
    const renamed = { Weight: 'Dicke' }
    useStore.getState().updateFontSettings(
      {
        axes: {
          ...axes!,
          axes: axes!.axes.map((axis) => ({ ...axis, name: 'Dicke' })),
        },
        sources: Object.fromEntries(
          Object.values(sources!).map((source) => [
            source.id,
            { ...source, location: renameAxisKeys(source.location, renamed) },
          ])
        ),
      },
      renamed
    )
    const fontData = useStore.getState().fontData!
    const { documentFields } = (
      imported.projectSourceData as {
        glyphs: { documentFields: Record<string, unknown> }
      }
    ).glyphs
    const document = createBaseGlyphsDocument(
      fontData,
      imported.projectMetadata,
      { formatVersion, sourceFields: documentFields }
    )
    const blob = serializeGlyphsFileToBlob(
      fontData,
      imported.projectMetadata,
      document,
      formatVersion
    )
    expect((await read(await blob.text())).summary).toEqual({
      axes: ['Dicke'],
      masters: [{ Dicke: 100 }, { Dicke: 200 }],
      rules: [{ Dicke: { min: 150 } }],
      places: [{ Dicke: 170 }],
    })
  }
)
