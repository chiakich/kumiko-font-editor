import 'fake-indexeddb/auto'

import { expect, it } from 'vitest'
import type { FontAxis, FontData, GlyphData, GlyphLayerData } from '@/domain'
import { interpolateGlyphLayer } from '@/font/glyphInterpolation'
import { parseDesignspace } from '@/lib/fontFormats/designspace'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import {
  listUfoTreePaths,
  materializeUfoTree,
} from '@/lib/fontFormats/ufoMaterialize'
import { saveProjectDraft } from '@/lib/project/projectRepository'

const makeLayer = (
  id: string,
  width: number,
  extra: Partial<GlyphLayerData> = {}
): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [
    {
      id: 'p',
      closed: true,
      nodes: [
        [0, 0],
        [width, 0],
        [width, 500],
      ].map(([x, y], index) => ({
        id: `n${index}`,
        kind: 'oncurve' as const,
        segmentType: 'line' as const,
        x: x!,
        y: y!,
      })),
    },
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width },
  ...extra,
})

const brace = (id: string, location: Record<string, number>, width: number) =>
  makeLayer(id, width, {
    type: 'brace',
    associatedMasterId: 'Light',
    braceLocation: location,
  })

const bracket = (id: string, master: string, min: number, width: number) =>
  makeLayer(id, width, {
    type: 'bracket',
    associatedMasterId: master,
    bracketAxisRules: { Weight: { min } },
  })

const makeGlyph = (id: string, special: GlyphLayerData[]): GlyphData => {
  const layers = [makeLayer('Light', 500), makeLayer('Black', 700), ...special]
  return {
    id,
    name: id,
    unicodes: [id.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')],
    activeLayerId: 'Light',
    layerOrder: layers.map((layer) => layer.id),
    layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
  }
}

const makeAxis = (name: string, tag: string): FontAxis => ({
  name,
  label: name,
  tag,
  minValue: 100,
  defaultValue: 100,
  maxValue: 900,
})

const makeFontData = (glyphs: Record<string, GlyphLayerData[]>): FontData => ({
  glyphs: Object.fromEntries(
    Object.entries(glyphs).map(([id, special]) => [id, makeGlyph(id, special)])
  ),
  glyphOrder: Object.keys(glyphs),
  axes: {
    axes: [makeAxis('Weight', 'wght'), makeAxis('Optical Size', 'opsz')],
    mappings: [],
  },
  sources: {
    Light: { id: 'Light', name: 'Light', location: { Weight: 100 } },
    Black: { id: 'Black', name: 'Black', location: { Weight: 900 } },
  },
  unitsPerEm: 1000,
})

const readFiles = async (projectId: string) => {
  const files: Record<string, string> = {}
  for await (const file of materializeUfoTree({ projectId })) {
    files[file.path] = file.text
  }
  expect(Object.keys(files).sort()).toEqual(
    (await listUfoTreePaths(projectId)).sort()
  )
  return files
}

const exportFiles = async (projectId: string, fontData: FontData) => {
  await saveProjectDraft({
    id: projectId,
    title: 'Family',
    lastModified: 1,
    fontData,
    projectSourceFormat: 'glyphs',
  })
  return readFiles(projectId)
}

const importFiles = async (files: Record<string, string>) =>
  importUfoWorkspaceEntries(
    Object.entries(files).map(([relativePath, text]) => ({
      relativePath,
      text,
    })),
    { title: 'Family', sourceFolderName: 'repo' } as never
  )

const exportAgain = async (
  projectId: string,
  imported: Awaited<ReturnType<typeof importFiles>>
) => {
  await saveProjectDraft({
    id: projectId,
    title: 'Family',
    lastModified: 1,
    fontData: imported.fontData,
    projectMetadata: imported.projectMetadata,
    projectSourceData: imported.projectSourceData,
    projectSourceFormat: imported.projectSourceFormat,
    projectRoundTripFormat: 'ufo',
  })
  return readFiles(projectId)
}

const readDesignspace = (files: Record<string, string>) =>
  parseDesignspace(files['Family.designspace']!)

const widthsIn = (files: Record<string, string>, ufo: string) =>
  Object.fromEntries(
    Object.entries(files).flatMap(([path, text]) => {
      const name = /<glyph name="([^"]+)"/.exec(text)?.[1]
      return path.startsWith(`${ufo}/`) && name
        ? [[name, Number(/advance width="(\d+)"/.exec(text)![1])]]
        : []
    })
  )

// All of it but settings, which only a project that was imported writes out.
const summarize = (files: Record<string, string>) => {
  const { sources, rules } = readDesignspace(files)
  const paths = Object.keys(files).sort()
  const widths = paths.map(
    (path) => /advance width="(\d+)"/.exec(files[path]!)?.[1]
  )
  return { paths, widths, sources, rules }
}

const bracesOf = (fontData: FontData) =>
  Object.fromEntries(
    Object.values(fontData.glyphs).map((glyph) => [
      glyph.id,
      Object.values(glyph.layers!)
        .filter((layer) => layer.type === 'brace')
        .map((layer) => [
          layer.braceLocation!.Weight,
          layer.braceLocation!['Optical Size'] ?? 100,
          layer.metrics.width,
        ])
        .sort(),
    ])
  )

const previewWidths = (fontData: FontData, id: string) =>
  [100, 300, 500, 600, 700, 900].map(
    (Weight) =>
      interpolateGlyphLayer({
        glyph: fontData.glyphs[id]!,
        axes: fontData.axes,
        sources: fontData.sources,
        location: { Weight, 'Optical Size': 100 },
      }).layer!.metrics.width
  )

it('writes one sparse UFO for each location of brace layers', async () => {
  const fontData = makeFontData({
    A: [
      brace('brace', { Weight: 500 }, 510),
      brace('late', { Weight: 700 }, 610),
    ],
    a: [brace('mid', { Weight: 500, 'Optical Size': 100 }, 520)],
    // The same id as the one of A, but elsewhere.
    B: [brace('brace', { Weight: 500, 'Optical Size': 400 }, 530)],
    C: [brace('on-master', { 'Optical Size': 100, Weight: 900 }, 999)],
    D: [],
  })
  const files = await exportFiles('braces', fontData)
  const { sources } = readDesignspace(files)
  expect(sources.map((source) => source.filename)).toEqual([
    'Light.ufo',
    'Black.ufo',
    'Weight500-Optical Size100.brace.ufo',
    'A-late.brace.ufo',
    'B-brace.brace.ufo',
  ])
  expect(widthsIn(files, sources[2]!.filename)).toEqual({ A: 510, a: 520 })
  expect(widthsIn(files, 'A-late.brace.ufo')).toEqual({ A: 610 })
  expect(widthsIn(files, 'B-brace.brace.ufo')).toEqual({ B: 530 })
  expect(widthsIn(files, 'Black.ufo').C).toBe(700)

  const imported = await importFiles(files)
  const { C, ...expected } = bracesOf(fontData)
  expect(C).toHaveLength(1)
  expect(bracesOf(imported.fontData)).toEqual({ ...expected, C: [] })

  expect(summarize(await exportAgain('braces again', imported))).toEqual(
    summarize(files)
  )
})

it('keeps brace files apart whose names differ only in case', async () => {
  const fontData = makeFontData({
    A: [brace('mid', { Weight: 400 }, 510)],
    a: [brace('mid', { Weight: 500 }, 520)],
  })
  const files = await exportFiles('case', fontData)
  expect(readDesignspace(files).sources[3]!.filename).toBe('a-mid-2.brace.ufo')
  const { fontData: imported } = await importFiles(files)
  expect(bracesOf(imported)).toEqual(bracesOf(fontData))
  expect(Object.keys(imported.sources!)).toEqual(['Light', 'Black'])
})

it('writes the bracket layer of each master to its own UFO', async () => {
  const fontData = makeFontData({
    A: [
      bracket('light-alt', 'Light', 600, 110),
      bracket('black-alt', 'Black', 600, 510),
    ],
    B: [bracket('only', 'Black', 600, 520)],
  })
  const files = await exportFiles('brackets', fontData)
  expect(readDesignspace(files).rules).toEqual([
    {
      name: 'A.light-alt',
      conditions: { Weight: { minimum: 600 } },
      substitutions: [{ name: 'A', with: 'A.bracket.light-alt' }],
    },
    {
      name: 'B.only',
      conditions: { Weight: { minimum: 600 } },
      substitutions: [{ name: 'B', with: 'B.bracket.only' }],
    },
  ])
  expect(widthsIn(files, 'Light.ufo')).toEqual({
    A: 500,
    B: 500,
    'A.bracket.light-alt': 110,
    'B.bracket.only': 500,
  })
  expect(widthsIn(files, 'Black.ufo')).toEqual({
    A: 700,
    B: 700,
    'A.bracket.light-alt': 510,
    'B.bracket.only': 520,
  })

  const imported = await importFiles(files)
  expect(
    Object.values(imported.fontData.glyphs.B!.layers!).map((layer) => [
      layer.id,
      layer.associatedMasterId,
    ])
  ).toEqual([
    ['Light', 'Light'],
    ['Black', 'Black'],
    ['only', 'Black'],
  ])
  for (const id of 'AB') {
    expect(previewWidths(imported.fontData, id)).toEqual(
      previewWidths(fontData, id)
    )
  }
  expect(summarize(await exportAgain('brackets again', imported))).toEqual(
    summarize(files)
  )
})

it('lets the narrower of two bracket rules win after a round trip', async () => {
  const fontData = makeFontData({
    A: [
      bracket('b', 'Light', 300, 120),
      bracket('a', 'Black', 600, 530),
      bracket('c', 'Light', 600, 130),
    ],
    // The wide one is last, so it hides the narrow one.
    B: [
      bracket('narrow', 'Light', 600, 130),
      bracket('wide', 'Light', 300, 120),
    ],
  })
  const files = await exportFiles('nested', fontData)
  const imported = await importFiles(files)
  for (const id of 'AB') {
    expect(previewWidths(imported.fontData, id)).toEqual(
      previewWidths(fontData, id)
    )
  }
  expect(widthsIn(files, 'Light.ufo')['B.bracket.narrow']).toBe(130)
  expect(summarize(await exportAgain('nested again', imported))).toEqual(
    summarize(files)
  )
})

it('keeps the files of bracket layers that older versions wrote apart', async () => {
  const files = await exportFiles(
    'two rules',
    makeFontData({ A: [bracket('light-alt', 'Light', 600, 110)] })
  )
  const added = (text: string) => text.replaceAll('light-alt', 'black-alt')
  for (const ufo of ['Light.ufo', 'Black.ufo']) {
    const path = Object.keys(files).find(
      (item) => item.startsWith(`${ufo}/`) && item.includes('light-alt')
    )!
    // Both had the outline of the layer in every master.
    files[path] = files[`Light.ufo/${path.split('/').slice(1).join('/')}`]!
    files[added(path)] = added(files[path]).replaceAll('110', '510')
    files[`${ufo}/glyphs/contents.plist`] = files[
      `${ufo}/glyphs/contents.plist`
    ]!.replace(/\s*<key>A\.bracket[^]*?<\/string>/, (entry) =>
      [entry, added(entry)].join('')
    )
  }
  files['Family.designspace'] = files['Family.designspace']!.replace(
    /\s*<rule [^]*?<\/rule>/,
    (rule) => rule + added(rule)
  )
  const imported = await importFiles(files)
  const again = await exportAgain('two rules again', imported)
  expect(summarize(again)).toEqual(summarize(files))
  // The first rule won in fonts built from these files.
  expect(previewWidths(imported.fontData, 'A').slice(-2)).toEqual([110, 110])
})

it('writes the one outline that older versions read to every master', async () => {
  const alt = bracket('alt', 'Light', 600, 110)
  const files = await exportFiles(
    'older',
    makeFontData({ A: [{ ...alt, sourceData: { ufo: { ufoId: 'Light' } } }] })
  )
  for (const ufo of ['Light.ufo', 'Black.ufo']) {
    expect(widthsIn(files, ufo)['A.bracket.alt']).toBe(110)
  }
})

it('gives substitutes names that features can use', async () => {
  const fontData = makeFontData({
    A: [
      bracket('[600]', 'Light', 600, 110),
      bracket('(600)', 'Light', 700, 120),
      bracket('long '.repeat(20), 'Light', 800, 130),
    ],
  })
  const files = await exportFiles('names', fontData)
  const names = Object.keys(widthsIn(files, 'Light.ufo')).filter((name) =>
    name.includes('bracket')
  )
  expect(names).toHaveLength(3)
  for (const name of names) {
    expect(name).toMatch(/^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/)
  }
  const imported = await importFiles(files)
  expect(summarize(await exportAgain('names again', imported))).toEqual(
    summarize(files)
  )
})
