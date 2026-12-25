import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'
import {
  createCanonicalGlyphsPackageData,
  serializeCanonicalGlyphsProjectToBlob,
} from '@/lib/fontFormats/canonicalGlyphsExport'
import {
  getGlyphsExportWarnings,
  serializeGlyphsFileToBlob,
} from '@/lib/fontFormats/glyphsExport'
import { createGlyphsPackageDataFromFontData } from '@/lib/fontFormats/glyphsPackage'
import type { GlyphsDocument } from '@/lib/fontFormats/glyphsDocument'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import type { FontData, GlyphData } from '@/domain'
import { GLYPHS_LABEL_COLORS } from '@/lib/color/kumikoColor'

const glyph = (id: string, name: string, unicode: string | null): GlyphData =>
  ({
    id,
    name,
    unicodes: unicode ? [unicode] : [],
    metrics: { width: 1000, lsb: 0, rsb: 0 },
    paths: [],
    components: [],
    componentRefs: [],
  }) as unknown as GlyphData

const layeredGlyph = (id: string, unicode: string | null): GlyphData => ({
  id,
  name: id,
  unicodes: unicode ? [unicode] : [],
  activeLayerId: 'M1',
  layerOrder: ['M1'],
  layers: {
    M1: {
      id: 'M1',
      name: 'Regular',
      type: 'master',
      associatedMasterId: 'M1',
      paths: [
        {
          id: `${id}-path`,
          closed: true,
          nodes: [
            {
              id: `${id}-n1`,
              x: 0,
              y: 0,
              kind: 'oncurve',
              segmentType: 'line',
            },
            {
              id: `${id}-n2`,
              x: 100,
              y: 0,
              kind: 'oncurve',
              segmentType: 'line',
            },
          ],
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 500, lsb: 0, rsb: 400 },
    },
  },
})

describe('serializeGlyphsFileToBlob glyph matching', () => {
  it('keeps a second glyph that shares a unicode with another', async () => {
    const fontData = {
      glyphs: {
        A: glyph('A', 'A', '0041'),
        'A.alt': glyph('A.alt', 'A.alt', '0041'),
      },
    } as unknown as FontData
    // The original document only knows about A; A.alt is a new glyph that also
    // carries unicode 0041 — it must not be dropped on export.
    const document = {
      glyphs: [{ glyphname: 'A', unicode: '0041' }],
    } as unknown as GlyphsDocument

    const text = await serializeGlyphsFileToBlob(
      fontData,
      null,
      document
    ).text()

    expect(text).toContain('A.alt')
    expect(text).toMatch(/glyphname = A\b/)
  })

  it('can force Glyphs 2 or Glyphs 3 geometry output', async () => {
    const fontData = {
      glyphs: {
        A: {
          ...glyph('A', 'A', '0041'),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [
                {
                  id: 'p1',
                  closed: true,
                  nodes: [
                    {
                      id: 'n1',
                      x: 0,
                      y: 0,
                      kind: 'oncurve',
                      segmentType: 'line',
                    },
                    {
                      id: 'n2',
                      x: 100,
                      y: 0,
                      kind: 'oncurve',
                      segmentType: 'line',
                    },
                  ],
                },
              ],
              components: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 400 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData

    const glyphs2 = await serializeGlyphsFileToBlob(
      fontData,
      null,
      null,
      2
    ).text()
    const glyphs3 = await serializeGlyphsFileToBlob(
      fontData,
      null,
      null,
      3
    ).text()

    expect(glyphs2).toContain('paths')
    expect(glyphs2).toContain('0 0 LINE')
    expect(glyphs2).not.toContain('.formatVersion')
    expect(glyphs3).toContain('.formatVersion = 3')
    expect(glyphs3).toContain('shapes')
    expect(glyphs3).toContain('(0,0,l)')
  })

  it('uses glyph id, not display name, as exported glyphname', async () => {
    const fontData = {
      glyphs: {
        arrowleft: {
          ...glyph('arrowleft', '←', '2190'),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [],
              components: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 500 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData

    const text = await serializeGlyphsFileToBlob(fontData, null, null, 3).text()

    expect(text).toContain('glyphname = arrowleft')
    expect(text).not.toContain('glyphname = "←"')
  })

  it('emits a Glyphs 3 transform matrix for sheared components', async () => {
    const fontData = {
      glyphs: {
        base: {
          ...glyph('base', 'base', null),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [],
              components: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 500 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
        composite: {
          ...glyph('composite', 'composite', null),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [],
              components: ['base'],
              componentRefs: [
                {
                  id: 'c1',
                  glyphId: 'base',
                  x: 20,
                  y: 30,
                  scaleX: 1,
                  scaleY: 1,
                  rotation: 0,
                  xyScale: 0.2,
                  yxScale: 0,
                  autoAlign: false,
                },
              ],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 500 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData
    const document = {
      '.formatVersion': 3,
      fontMaster: [{ id: 'M1', name: 'Regular' }],
      glyphs: [
        { glyphname: 'base', layers: [{ layerId: 'M1', width: 500 }] },
        { glyphname: 'composite', layers: [{ layerId: 'M1', width: 500 }] },
      ],
    } as unknown as GlyphsDocument

    const text = await serializeGlyphsFileToBlob(
      fontData,
      null,
      document
    ).text()

    expect(text).toContain('ref = base')
    expect(text).toContain('transform = (1,0.2,0,1,20,30)')
    expect(text).toContain('automaticAlignment = 0')
    expect(text).not.toContain('scale = (1,1)')
    expect(getGlyphsExportWarnings(fontData, 3)).toMatchObject([
      {
        code: 'glyphs3-shear-transform-unverified',
        glyphId: 'composite',
        layerId: 'M1',
        componentId: 'c1',
      },
    ])
    expect(getGlyphsExportWarnings(fontData, 2)).toEqual([])
  })

  it('emits brace and bracket layer attributes from canonical layer metadata', async () => {
    const axis = { minValue: 0, defaultValue: 100, maxValue: 900 }
    const fontData = {
      axes: {
        axes: [
          { ...axis, name: 'Weight', label: 'Weight', tag: 'wght' },
          { ...axis, name: 'Width', label: 'Width', tag: 'wdth' },
        ],
        mappings: [],
      },
      glyphs: {
        A: {
          ...glyph('A', 'A', '0041'),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              type: 'master',
              associatedMasterId: 'M1',
              paths: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 500 },
            },
            brace: {
              id: 'brace',
              name: 'Brace',
              type: 'brace',
              associatedMasterId: 'M1',
              braceLocation: { Weight: 150 },
              paths: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 520, lsb: 0, rsb: 520 },
            },
            bracket: {
              id: 'bracket',
              name: 'Bracket',
              type: 'bracket',
              associatedMasterId: 'M1',
              bracketAxisRules: { Weight: { min: 150, max: 200 } },
              paths: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 530, lsb: 0, rsb: 530 },
            },
          },
          layerOrder: ['M1', 'brace', 'bracket'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData

    const layersOf = async (version: 2 | 3) => {
      const blob = serializeGlyphsFileToBlob(fontData, null, null, version)
      const document = parseOpenStep(await blob.text()) as GlyphsDocument
      return document.glyphs![0].layers as Record<string, unknown>[]
    }

    expect((await layersOf(3)).map((layer) => layer.attributes)).toEqual([
      undefined,
      { coordinates: [150, 100] },
      { axisRules: [{ min: 150, max: 200 }, {}] },
    ])
    expect((await layersOf(2)).map((layer) => layer.name)).toEqual([
      'Regular',
      'Brace {150, 100}',
      'Bracket [150]',
    ])
  })

  it('emits canonical and preserved Glyphs metadata fields', async () => {
    const fontData = {
      glyphs: {
        A: {
          ...glyph('A', 'A', '0041'),
          note: 'Needs review',
          leftMetricsKey: 'H',
          rightMetricsKey: 'O',
          color: GLYPHS_LABEL_COLORS[7],
          customData: {
            reviewed: 1,
            'com.kumiko.needsReview': { M1: 'hash' },
          },
          sourceData: { glyphs: { fields: { script: 'latin' } } },
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              locked: true,
              visible: false,
              color: GLYPHS_LABEL_COLORS[3],
              image: {
                fileName: 'Images/A.png',
                xScale: 1,
                xyScale: 0.1,
                yxScale: 0.2,
                yScale: 1,
                xOffset: 30,
                yOffset: 40,
                customData: { alpha: 60 },
              },
              background: {
                paths: [
                  {
                    id: 'bgp1',
                    closed: false,
                    nodes: [
                      {
                        id: 'bgn1',
                        x: 10,
                        y: 10,
                        kind: 'oncurve',
                        segmentType: 'line',
                      },
                      {
                        id: 'bgn2',
                        x: 90,
                        y: 10,
                        kind: 'oncurve',
                        segmentType: 'line',
                      },
                    ],
                  },
                ],
                componentRefs: [],
                anchors: [],
                guidelines: [],
                metrics: { width: 500, lsb: 0, rsb: 500 },
              },
              hints: [
                { type: 'stem', horizontal: 1, position: 120, width: 20 },
              ],
              customData: { layerFlag: 1 },
              sourceData: { glyphs: { fields: { color: 3 } } },
              paths: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 500 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData

    const text = await serializeGlyphsFileToBlob(fontData, null, null, 2).text()

    expect(text).toContain('note = "Needs review"')
    expect(text).toContain('leftMetricsKey = H')
    expect(text).toContain('rightMetricsKey = O')
    expect(text).toContain('script = latin')
    expect(text).toContain('color = 7')
    expect(text).toContain('userData = {')
    expect(text).toContain('reviewed = 1')
    expect(text).not.toContain('needsReview')
    expect(text).toContain('locked = 1')
    expect(text).toContain('visible = 0')
    expect(text).toContain('layerFlag = 1')
    expect(text).toContain('color = 3')
    expect(text).toContain('hints = (')
    expect(text).toContain('type = stem')
    expect(text).toContain('position = 120')
    expect(text).toContain('backgroundImage = {')
    expect(text).toContain('path = Images/A.png')
    expect(text).toContain('transform = "{1, 0.1, 0.2, 1, 30, 40}"')
    expect(text).toContain('alpha = 60')
    expect(text).toContain('background = {')
    expect(text).toContain('10 10 LINE')
    expect(text).toContain('90 10 LINE')
  })

  it('emits element identifiers, custom data, and preserved source fields', async () => {
    const fontData = {
      glyphs: {
        base: {
          ...glyph('base', 'base', null),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [
                {
                  id: 'path-A',
                  identifier: 'path-A',
                  name: 'outline',
                  customData: { pathFlag: 1 },
                  sourceData: { glyphs: { fields: { pathRole: 'primary' } } },
                  closed: true,
                  nodes: [
                    {
                      id: 'n1',
                      x: 0,
                      y: 0,
                      kind: 'oncurve',
                      segmentType: 'line',
                    },
                    {
                      id: 'n2',
                      x: 100,
                      y: 0,
                      kind: 'oncurve',
                      segmentType: 'line',
                    },
                  ],
                },
              ],
              componentRefs: [],
              anchors: [
                {
                  id: 'anchor-top',
                  identifier: 'anchor-top',
                  name: 'top',
                  x: 50,
                  y: 700,
                  customData: { anchorFlag: 1 },
                  sourceData: { glyphs: { fields: { anchorRole: 'mark' } } },
                },
              ],
              guidelines: [
                {
                  id: 'guide-left',
                  identifier: 'guide-left',
                  name: 'left',
                  x: 20,
                  y: 0,
                  angle: 90,
                  locked: true,
                  customData: { guideFlag: 1 },
                  sourceData: { glyphs: { fields: { guideRole: 'stem' } } },
                },
              ],
              metrics: { width: 500, lsb: 0, rsb: 400 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
        composite: {
          ...glyph('composite', 'composite', null),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [],
              componentRefs: [
                {
                  id: 'comp-A',
                  identifier: 'comp-A',
                  glyphId: 'base',
                  x: 10,
                  y: 20,
                  scaleX: 1,
                  scaleY: 1,
                  rotation: 0,
                  customData: { componentFlag: 1 },
                  sourceData: {
                    glyphs: { fields: { componentRole: 'base' } },
                  },
                },
              ],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 500 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData

    const text = await serializeGlyphsFileToBlob(fontData, null, null, 2).text()

    expect(text).toContain('identifier = path-A')
    expect(text).toContain('name = outline')
    expect(text).toContain('pathRole = primary')
    expect(text).toContain('pathFlag = 1')
    expect(text).toContain('identifier = anchor-top')
    expect(text).toContain('anchorRole = mark')
    expect(text).toContain('anchorFlag = 1')
    expect(text).toContain('identifier = guide-left')
    expect(text).toContain('guideRole = stem')
    expect(text).toContain('guideFlag = 1')
    expect(text).toContain('identifier = comp-A')
    expect(text).toContain('componentRole = base')
    expect(text).toContain('componentFlag = 1')
  })

  it('generates a Glyphs package from canonical fontData', () => {
    const fontData = {
      unitsPerEm: 1000,
      glyphs: {
        A: {
          ...glyph('A', 'A', '0041'),
          layers: {
            M1: {
              id: 'M1',
              name: 'Regular',
              associatedMasterId: 'M1',
              paths: [
                {
                  id: 'p1',
                  closed: true,
                  nodes: [
                    {
                      id: 'n1',
                      x: 0,
                      y: 0,
                      kind: 'oncurve',
                      segmentType: 'line',
                    },
                    {
                      id: 'n2',
                      x: 100,
                      y: 0,
                      kind: 'oncurve',
                      segmentType: 'line',
                    },
                  ],
                },
              ],
              components: [],
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 500, lsb: 0, rsb: 400 },
            },
          },
          layerOrder: ['M1'],
          activeLayerId: 'M1',
        },
      },
    } as unknown as FontData

    const packageData = createGlyphsPackageDataFromFontData({
      fontData,
      projectMetadata: {
        familyName: 'Canon',
        fontMasters: [{ id: 'M1', name: 'Regular' }],
      },
      packageName: 'Canon',
    })

    expect(packageData.packageName).toBe('Canon.glyphspackage')
    expect(Object.keys(packageData.files).sort()).toEqual([
      'fontinfo.plist',
      'glyphs/A_.glyph',
      'order.plist',
    ])
    expect(packageData.files['fontinfo.plist']).toContain('.formatVersion = 3')
    expect(packageData.files['fontinfo.plist']).toContain('familyName = Canon')
    expect(packageData.files['fontinfo.plist']).not.toContain('glyphs =')
    expect(packageData.files['glyphs/A_.glyph']).toContain('glyphname = A')
    expect(packageData.files['glyphs/A_.glyph']).toContain('shapes')
    expect(packageData.files['glyphs/A_.glyph']).toContain('(0,0,l)')
    expect(packageData.files['order.plist']).toContain('A')
  })

  it('exports Glyphs directly from canonical project records', async () => {
    await saveProjectDraft({
      id: 'canonical-glyphs-export',
      title: 'Canonical Glyphs Export',
      lastModified: 20,
      createdAt: 10,
      updatedAt: 20,
      fontData: {
        unitsPerEm: 1000,
        glyphOrder: ['B', 'A'],
        glyphs: {
          A: layeredGlyph('A', '0041'),
          B: layeredGlyph('B', '0042'),
        },
      },
      projectMetadata: {
        familyName: 'Canonical Glyphs Export',
        fontMasters: [{ id: 'M1', name: 'Regular' }],
      },
      projectSourceFormat: 'glyphs',
    })

    const result = await serializeCanonicalGlyphsProjectToBlob({
      projectId: 'canonical-glyphs-export',
      formatVersion: 3,
      batchSize: 1,
    })
    const text = await result.blob.text()

    expect(result.totalGlyphs).toBe(2)
    expect(result.warnings).toEqual([])
    expect(text).toContain('familyName = "Canonical Glyphs Export"')
    expect(text).toContain('.formatVersion = 3')
    expect(text.indexOf('glyphname = B')).toBeLessThan(
      text.indexOf('glyphname = A')
    )
    expect(text).toContain('(0,0,l)')
  })

  it('exports Glyphs package files directly from canonical project records', async () => {
    await saveProjectDraft({
      id: 'canonical-glyphspackage-export',
      title: 'Canonical Glyphs Package',
      lastModified: 20,
      createdAt: 10,
      updatedAt: 20,
      fontData: {
        unitsPerEm: 1000,
        glyphOrder: ['B', 'A'],
        glyphs: {
          A: layeredGlyph('A', '0041'),
          B: layeredGlyph('B', '0042'),
        },
      },
      projectMetadata: {
        familyName: 'Canonical Glyphs Package',
        fontMasters: [{ id: 'M1', name: 'Regular' }],
      },
      projectGlyphsPackage: { packageName: 'CanonicalPackage.glyphspackage' },
      projectSourceFormat: 'glyphspackage',
    })

    const packageData = await createCanonicalGlyphsPackageData({
      projectId: 'canonical-glyphspackage-export',
      batchSize: 1,
    })

    expect(packageData.packageName).toBe('CanonicalPackage.glyphspackage')
    expect(packageData.totalGlyphs).toBe(2)
    expect(packageData.warnings).toEqual([])
    expect(packageData.files['fontinfo.plist']).toContain(
      'familyName = "Canonical Glyphs Package"'
    )
    expect(packageData.files['glyphs/B_.glyph']).toContain('glyphname = B')
    expect(packageData.files['glyphs/A_.glyph']).toContain('glyphname = A')
    expect(packageData.files['order.plist'].indexOf('B')).toBeLessThan(
      packageData.files['order.plist'].indexOf('A')
    )
  })
})
