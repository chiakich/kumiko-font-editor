import 'fake-indexeddb/auto'

import { expect, it } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import { serializeCanonicalGlyphsProjectToBlob } from '@/lib/fontFormats/canonicalGlyphsExport'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import { materializeUfoTree } from '@/lib/fontFormats/ufoMaterialize'
import {
  loadProjectDraft,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { withStroke, withoutStroke, type Stroke } from '@/lib/strokes/stroke'
import { outlineStroke } from '@/lib/strokes/strokeOutline'
import { STROKES_KEY } from '@/lib/strokes/strokeRecords'

const makeStroke = (width: number, cut: Stroke['cut']): Stroke => ({
  line: [
    { x: 400, y: 700, kind: 'oncurve' },
    { x: 400, y: 400.29, kind: 'offcurve' },
    { x: 260.37, y: 89.02, kind: 'offcurve' },
    { x: 40, y: 0, kind: 'oncurve' },
  ],
  weight: { x: width, y: width / 2 },
  cut,
  startWeight: 180,
  endWeight: 20,
})

const makePath = (
  id: string,
  stroke: Stroke,
  kind: 'cubic' | 'quadratic'
): PathData =>
  withStroke(
    { id, closed: true, nodes: [] },
    outlineStroke(stroke, { kind })!,
    stroke
  )

const box: PathData = {
  id: 'box',
  closed: true,
  nodes: [
    [500, 0],
    [600, 0],
    [600, 100],
  ].map(([x, y], index) => ({
    id: `b${index}`,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
    x: x!,
    y: y!,
  })),
}

const makeLayer = (id: string, paths: PathData[]): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width: 1000 },
})

const makeGlyph = (id: string, layers: GlyphLayerData[]): GlyphData => ({
  id,
  name: id,
  unicodes: [id.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')],
  activeLayerId: 'Light',
  layerOrder: layers.map((layer) => layer.id),
  layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
})

const makeFontData = (kind: 'cubic' | 'quadratic'): FontData => ({
  glyphs: {
    A: makeGlyph('A', [
      makeLayer('Light', [box, makePath('p', makeStroke(40, 'level'), kind)]),
      makeLayer('Black', [box, makePath('p', makeStroke(120, 'round'), kind)]),
    ]),
    B: makeGlyph('B', [makeLayer('Light', [box]), makeLayer('Black', [box])]),
  },
  glyphOrder: ['A', 'B'],
  axes: {
    axes: [
      {
        name: 'Weight',
        label: 'Weight',
        tag: 'wght',
        minValue: 100,
        defaultValue: 100,
        maxValue: 900,
      },
    ],
    mappings: [],
  },
  sources: {
    Light: { id: 'Light', name: 'Light', location: { Weight: 100 } },
    Black: { id: 'Black', name: 'Black', location: { Weight: 900 } },
  },
  unitsPerEm: 1000,
})

const strokesIn = (fontData: FontData, id = 'A') =>
  Object.values(fontData.glyphs[id]!.layers!).map(({ paths }) =>
    paths.map(({ stroke }) => stroke)
  )

const save = (id: string, more: object) =>
  saveProjectDraft({
    id,
    title: 'Family',
    lastModified: 1,
    ...more,
  } as Parameters<typeof saveProjectDraft>[0])

const writeUfo = async (projectId: string) => {
  const files: Record<string, string> = {}
  for await (const file of materializeUfoTree({ projectId })) {
    files[file.path] = file.text
  }
  return files
}

const readUfo = (files: Record<string, string>) =>
  importUfoWorkspaceEntries(
    Object.entries(files).map(([relativePath, text]) => ({
      relativePath,
      text,
    })),
    { title: 'Family', sourceFolderName: 'repo' } as never
  )

const mapPaths = (
  fontData: FontData,
  change: (path: PathData) => PathData
): FontData => ({
  ...fontData,
  glyphs: Object.fromEntries(
    Object.entries(fontData.glyphs).map(([id, glyph]) => [
      id,
      {
        ...glyph,
        layers: Object.fromEntries(
          Object.entries(glyph.layers!).map(([layerId, layer]) => [
            layerId,
            { ...layer, paths: layer.paths.map(change) },
          ])
        ),
      },
    ])
  ),
})

it('keeps strokes in a saved project', async () => {
  const fontData = makeFontData('cubic')
  await save('strokes-draft', { fontData, projectSourceFormat: 'ufo' })
  const draft = await loadProjectDraft('strokes-draft')
  expect(strokesIn(draft!.fontData)).toEqual(strokesIn(fontData))
})

it('keeps strokes and review comments of one glyph apart in UFO files', async () => {
  const fontData = makeFontData('cubic')
  const comments = ['Light', 'Black'].map((masterId) => ({
    id: `c-${masterId}`,
    masterId,
    x: 40,
    y: 0,
    text: 'Longer',
    created: '2026-12-24T00:00:00.000Z',
  }))
  fontData.glyphs.A!.comments = comments
  await save('strokes-comments', { fontData, projectSourceFormat: 'glyphs' })
  const files = await writeUfo('strokes-comments')
  const imported = await readUfo(files)
  expect(strokesIn(imported.fontData)).toEqual(strokesIn(fontData))
  expect(
    imported.fontData.glyphs.A!.comments!.map(({ id, text }) => [id, text])
  ).toEqual(comments.map(({ id, text }) => [id, text]))
  await save('strokes-comments-2', imported)
  const again = await writeUfo('strokes-comments-2')
  for (const [path, text] of Object.entries(files)) {
    if (path.endsWith('.glif')) expect(again[path]).toBe(text)
  }
})

it.each(['cubic', 'quadratic'] as const)(
  'keeps %s strokes of every master in UFO files',
  async (kind) => {
    const fontData = makeFontData(kind)
    await save(`strokes-ufo-${kind}`, {
      fontData,
      projectSourceFormat: 'glyphs',
    })
    const files = await writeUfo(`strokes-ufo-${kind}`)
    const glifs = Object.entries(files).filter(([path]) =>
      path.endsWith('.glif')
    )
    expect(
      glifs.filter(([, text]) => text.includes(STROKES_KEY)).map(([p]) => p)
    ).toEqual(glifs.map(([p]) => p).filter((path) => path.includes('A_')))

    const imported = await readUfo(files)
    expect(strokesIn(imported.fontData)).toEqual(strokesIn(fontData))

    await save(`strokes-ufo-${kind}-2`, imported)
    const again = await writeUfo(`strokes-ufo-${kind}-2`)
    for (const [path, text] of glifs) {
      expect(again[path]).toBe(text)
    }
    const plain = mapPaths(imported.fontData, withoutStroke)
    await save(`strokes-ufo-${kind}-3`, { ...imported, fontData: plain })
    expect(
      Object.values(await writeUfo(`strokes-ufo-${kind}-3`)).some((text) =>
        text.includes(STROKES_KEY)
      )
    ).toBe(false)
  }
)

it.each([
  [2, 'cubic'],
  [3, 'cubic'],
  [3, 'quadratic'],
] as const)(
  'keeps the strokes in a Glyphs %i file (%s)',
  async (formatVersion, kind) => {
    const fontData = makeFontData(kind)
    const id = `strokes-glyphs-${formatVersion}-${kind}`
    await save(id, { fontData, projectSourceFormat: 'glyphs' })
    const { blob } = await serializeCanonicalGlyphsProjectToBlob({
      projectId: id,
      formatVersion,
    })
    const text = await blob.text()
    expect(text.split(STROKES_KEY)).toHaveLength(3)
    const imported = await importGlyphsFile(new File([text], 'T.glyphs'))
    expect(strokesIn(imported.fontData)).toEqual(strokesIn(fontData))
  }
)
