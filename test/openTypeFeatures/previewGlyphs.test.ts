import 'fake-indexeddb/auto'

import { beforeAll, describe, expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { buildExportSfntBuffer } from '@/lib/fontFormats/fontBinaryFormat'
import { completePreviewGlyphs } from '@/lib/fontFormats/previewGlyphs'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures'
import {
  loadProjectDraftMetadata,
  saveProjectDraft,
} from '@/lib/project/projectRepository'

const LAYER = 'public.default'

const makeGlyph = (id: string, unicode: string, width: number): GlyphData => ({
  id,
  name: id,
  unicodes: [unicode],
  activeLayerId: LAYER,
  layerOrder: [LAYER],
  layers: {
    [LAYER]: {
      id: LAYER,
      name: LAYER,
      type: 'master',
      associatedMasterId: LAYER,
      paths: [
        {
          id: `${id}-path`,
          closed: true,
          nodes: [
            { id: `${id}-1`, x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
            {
              id: `${id}-2`,
              x: width,
              y: 0,
              kind: 'oncurve',
              segmentType: 'line',
            },
            {
              id: `${id}-3`,
              x: width,
              y: 700,
              kind: 'oncurve',
              segmentType: 'line',
            },
          ],
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width, lsb: 0, rsb: 0 },
    },
  },
})

describe('preview font glyphs', () => {
  let glyphs: Record<string, GlyphData>

  beforeAll(async () => {
    await saveProjectDraft({
      id: 'preview',
      title: 'Preview',
      lastModified: 1,
      fontData: {
        glyphOrder: ['A', 'V'],
        glyphs: {
          A: makeGlyph('A', '0041', 600),
          V: makeGlyph('V', '0056', 500),
        },
      },
    })
    const draft = await loadProjectDraftMetadata('preview')
    glyphs = draft!.fontData!.glyphs
  })

  it('shapes glyphs whose outlines are not in memory', async () => {
    const buffer = buildExportSfntBuffer({
      fontData: { unitsPerEm: 1000 },
      glyphs: await completePreviewGlyphs('preview', Object.values(glyphs), []),
    })
    const run = await shapeTextWithHarfBuzz(buffer, 'AV', {
      includeGlyphShapes: true,
    })
    expect(run.glyphs.map((glyph) => glyph.xAdvance)).toEqual([600, 500])
    expect(run.glyphs.every((glyph) => Boolean(glyph.svgPath))).toBe(true)
  })

  it('keeps unsaved edits', async () => {
    const edited = makeGlyph('A', '0041', 800)
    const [first, second] = await completePreviewGlyphs(
      'preview',
      [edited, { ...glyphs.V!, unicodes: ['0057'] }],
      []
    )
    expect(first).toBe(edited)
    expect(second!.unicodes).toEqual(['0057'])
    expect(second!.layers![LAYER]!.metrics.width).toBe(500)
  })

  it('draws every glyph from the same master, wherever each was left', async () => {
    const withMasters = (
      id: string,
      unicode: string,
      activeLayerId: string
    ) => {
      const layerOf = (master: string, width: number) => ({
        ...makeGlyph(id, unicode, width).layers![LAYER]!,
        id: master,
        name: master,
        associatedMasterId: master,
      })
      return {
        ...makeGlyph(id, unicode, 0),
        activeLayerId,
        layerOrder: ['light', 'bold', 'backup'],
        layers: {
          light: layerOf('light', 400),
          bold: layerOf('bold', 700),
          backup: { ...layerOf('backup', 100), type: 'backup' as const },
        },
      }
    }
    await saveProjectDraft({
      id: 'masters',
      title: 'Masters',
      lastModified: 1,
      fontData: {
        glyphOrder: ['A', 'V'],
        glyphs: {
          A: withMasters('A', '0041', 'light'),
          V: withMasters('V', '0056', 'backup'),
        },
      },
    })
    const saved = (await loadProjectDraftMetadata('masters'))!.fontData!.glyphs
    const widths = async (glyphList: GlyphData[], masterIds: string[]) =>
      (await completePreviewGlyphs('masters', glyphList, masterIds)).map(
        (glyph) => glyph.layers![glyph.activeLayerId!]!.metrics.width
      )
    expect(await widths(Object.values(saved), ['bold'])).toEqual([700, 700])
    expect(await widths(Object.values(saved), ['gone', 'light'])).toEqual([
      400, 400,
    ])
    expect(
      await widths([saved.A!, withMasters('V', '0056', 'backup')], ['bold'])
    ).toEqual([700, 700])
  })
})
