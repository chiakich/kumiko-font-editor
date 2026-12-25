import { expect, it } from 'vitest'
import { importGlyphsPackage } from '@/lib/fontFormats/adapters/glyphs'
import { createGlyphsPackageDataFromGlyphBatches } from '@/lib/fontFormats/glyphsPackage'

const MASTER = '{ id = m1; name = Regular; }'

const makeFile = (path: string, text: string) => {
  const file = new File([text], path.split('/').at(-1)!)
  Object.defineProperty(file, 'webkitRelativePath', {
    value: `Test.glyphspackage/${path}`,
  })
  return file
}

// Files by their names, each with the name and the width of its glyph.
const open = (files: Record<string, [name: string, width: number]>) =>
  importGlyphsPackage([
    makeFile(
      'fontinfo.plist',
      `{ .formatVersion = 3; familyName = Test; fontMaster = ( ${MASTER} ); }`
    ),
    makeFile(
      'order.plist',
      `(${Object.values(files)
        .map(([name]) => `"${name}"`)
        .join(', ')})`
    ),
    // Not in the order of the list.
    ...Object.entries(files)
      .reverse()
      .map(([fileName, [name, width]]) =>
        makeFile(
          `glyphs/${fileName}`,
          `{ glyphname = "${name}"; layers = ( { layerId = m1; width = ${width}; } ); }`
        )
      ),
  ])

const save = async ({
  fontData,
  projectGlyphsPackage,
}: Awaited<ReturnType<typeof open>>) => {
  const { files } = await createGlyphsPackageDataFromGlyphBatches({
    baseFontData: fontData,
    projectMetadata: null,
    packageData: projectGlyphsPackage,
    glyphBatches: (async function* () {
      yield fontData.glyphOrder!.map((id) => fontData.glyphs[id])
    })(),
  })
  return Object.keys(files)
    .filter((path) => path.startsWith('glyphs/'))
    .map((path) => path.slice('glyphs/'.length))
}

it('names files as Glyphs does, so that A and a are two files', async () => {
  const files = {
    'A_.glyph': ['A', 1],
    'a.glyph': ['a', 2],
    'A_E_.glyph': ['AE', 3],
    'A_e.glyph': ['Ae', 4],
    '_corner.vT_urn.glyph': ['.corner.vTurn', 5],
    '_part.moon.glyph': ['_part.moon', 6],
    'uni6709.glyph': ['uni6709', 7],
  } satisfies Record<string, [string, number]>
  const project = await open(files)
  expect(project.projectGlyphsPackage).toEqual({
    packageName: 'Test.glyphspackage',
  })
  expect(project.fontData.glyphOrder).toEqual(
    Object.values(files).map(([name]) => name)
  )
  expect(await save(project)).toEqual(Object.keys(files))
})

it('reads glyphs by what is in their files, whose names it keeps', async () => {
  const files = {
    // Kumiko used to write these, on a disk that tells them apart.
    'A.glyph': ['A', 1],
    'a.glyph': ['a', 2],
    'second.glyph': ['uni6709', 3],
    'uni6709.glyph': ['uni660E', 4],
  } satisfies Record<string, [string, number]>
  const project = await open(files)
  expect(
    project.fontData.glyphOrder!.map((id) => {
      const { layers } = project.fontData.glyphs[id]
      return [id, layers!.m1.metrics.width]
    })
  ).toEqual(Object.values(files))
  expect(await save(project)).toEqual([
    'A.glyph',
    'a_2.glyph',
    'second.glyph',
    'uni6709.glyph',
  ])
})

it('gives no two glyphs file names that differ in case alone', async () => {
  const names = ['A', 'a_', 'a', 'É', 'é', 'e\u0301', 'x/y', 'x y', '.a', '_a']
  const project = await open(
    Object.fromEntries(
      names.map((name, index) => [`${index}.glyph`, [name, 1]])
    )
  )
  const saved = await save({ ...project, projectGlyphsPackage: null })
  expect(saved).toHaveLength(names.length)
  expect(
    new Set(saved.map((name) => name.normalize().toLowerCase())).size
  ).toBe(names.length)
})
