import 'fake-indexeddb/auto'

import opentype from 'opentype.js'
import { expect, it, vi } from 'vitest'
import {
  exportCanonicalProjectAsBinary,
  exportCanonicalProjectAsVariableOtfs,
  exportCanonicalProjectInstanceAsBinary,
} from '@/lib/fontFormats/canonicalBinaryExport'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import {
  importFea,
  makeGlyph,
} from '../openTypeFeatures/openTypeFeatureTestHelpers'

const { compiled } = vi.hoisted(() => ({ compiled: [] as string[] }))
vi.mock('@/lib/openTypeFeatures/openTypeFeatureCompilerWorkerClient', () => ({
  compileFontWithFeatures: async (fontBuffer: ArrayBuffer, fea: string) => {
    compiled.push(fea)
    return { fontBuffer }
  },
}))
vi.mock('@/lib/fontFormats/variableFontExportWorkerClient', () => ({
  buildVariableFontWithFontTools: async (
    _: string,
    masters: { fontBuffer: ArrayBuffer }[]
  ) =>
    structuredClone(masters, {
      transfer: masters.map(({ fontBuffer }) => fontBuffer),
    })[0].fontBuffer,
}))

it('keeps the kerning when the features are left out', async () => {
  const projectId = 'without-features'
  const layers = ['Light', 'Bold']
  const glyphs = [makeGlyph('A', '0041'), makeGlyph('V', '0056')].map(
    (glyph) => {
      const layer = {
        paths: [],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 600, lsb: 0, rsb: 600 },
      }
      return {
        ...glyph,
        activeLayerId: 'Light',
        layerOrder: layers,
        layers: Object.fromEntries(
          layers.map((id) => [
            id,
            { ...layer, id, name: id, type: 'master', associatedMasterId: id },
          ])
        ),
      } as typeof glyph
    }
  )
  await saveProjectDraft({
    id: projectId,
    title: 'Test',
    lastModified: 1,
    fontData: {
      glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
      glyphOrder: ['A', 'V'],
      unitsPerEm: 1000,
      openTypeFeatures: importFea('feature liga { sub A V by V; } liga;'),
      kerningPairs: [
        {
          left: { kind: 'glyph', glyph: 'A' },
          right: { kind: 'glyph', glyph: 'V' },
          value: -50,
        },
      ],
      axes: {
        axes: [
          {
            name: 'Weight',
            label: 'Weight',
            tag: 'wght',
            minValue: 0,
            defaultValue: 0,
            maxValue: 100,
          },
        ],
        mappings: [],
      },
      sources: {
        Light: { id: 'Light', name: 'Light', location: { Weight: 0 } },
        Bold: { id: 'Bold', name: 'Bold', location: { Weight: 100 } },
      },
      exportInstances: [
        { id: 'i', name: 'i', location: { Weight: 50 }, export: true },
      ],
    },
  })
  const exportAll = async (withoutFeatures: boolean) => {
    compiled.length = 0
    const input = { projectId, format: 'otf' as const, withoutFeatures }
    const fonts = [
      await exportCanonicalProjectAsBinary(input),
      await exportCanonicalProjectInstanceAsBinary({
        ...input,
        instanceId: 'i',
      }),
      (await exportCanonicalProjectAsVariableOtfs(input)).fonts[0].blob,
    ]
    for (const font of fonts) {
      const { glyphs } = opentype.parse(await font.arrayBuffer())
      expect(glyphs.length).toBe(3)
    }
    return compiled.map((fea) => [
      fea.includes('feature liga'),
      fea.includes('pos A V -50'),
    ])
  }
  const every = (row: boolean[]) => Array.from({ length: 3 }, () => row)
  expect(await exportAll(false)).toEqual(every([true, true]))
  expect(await exportAll(true)).toEqual(every([false, true]))
})
