import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'
import { Window } from 'happy-dom'
import { strFromU8, unzipSync } from 'fflate'
import {
  parseDesignspace,
  designspaceToExportInstances,
  designspaceToFontAxes,
  serializeDesignspace,
} from '@/lib/fontFormats/designspace'
import {
  buildMultiMasterFontData,
  importUfoWorkspaceEntries,
  listDesignspaceCandidates,
  resolveSourceRefs,
  resolveDefaultSourceRef,
  type UfoWorkspaceEntry,
} from '@/lib/fontFormats/ufoFormat'
import { getGlyphLayer } from '@/domain/glyphLayer'
import type {
  UfoGlyphRecord,
  UfoMetadataRecord,
} from '@/lib/fontFormats/ufoTypes'
import { exportCanonicalFontDataAsUfoZip } from './canonicalUfoExportTestUtils'

const testWindow = new Window()
globalThis.DOMParser ??= testWindow.DOMParser as typeof globalThis.DOMParser
globalThis.Node ??= testWindow.Node as typeof globalThis.Node
globalThis.Element ??= testWindow.Element as typeof globalThis.Element

const DESIGNSPACE = `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="4.1">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="sources/Light.ufo" name="Light" stylename="Light">
      <location><dimension name="Weight" xvalue="0"/></location>
    </source>
    <source filename="sources/Bold.ufo" name="Bold" stylename="Bold">
      <location><dimension name="Weight" xvalue="100"/></location>
    </source>
  </sources>
</designspace>`

const metadata = (ufoId: string): UfoMetadataRecord => ({
  projectId: 'p',
  ufoId,
  relativePath: ufoId,
  metainfo: {},
  fontinfo: { unitsPerEm: 1000 },
  lib: {},
  groups: {},
  kerning: {},
  featuresText: null,
  layers: [{ layerId: 'public.default', glyphDir: 'glyphs' }],
  contents: { A: 'A.glif' },
  glyphOrder: ['A'],
  updatedAt: 0,
})

const glyphRecord = (
  ufoId: string,
  x: number,
  width: number
): UfoGlyphRecord => ({
  projectId: 'p',
  ufoId,
  layerId: 'public.default',
  glyphName: 'A',
  fileName: 'A.glif',
  sourceHash: null,
  unicodes: ['0041'],
  advance: { width, height: null },
  anchors: [],
  guidelines: [],
  contours: [{ points: [{ x, y: 0, type: 'line' }] }],
  components: [],
  note: null,
  image: null,
  lib: null,
  dirty: false,
  dirtyIndex: 0,
  updatedAt: 0,
})

const EMPTY_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict/></plist>`

const contentsPlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>A</key><string>A.glif</string></dict></plist>`

const layercontentsPlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
  <array>
    <array>
      <string>public.default</string>
      <string>glyphs</string>
    </array>
    <array>
      <string>support.crossbar</string>
      <string>glyphs.support.crossbar</string>
    </array>
  </array>
</plist>`

const glif = (
  x: number,
  width: number
) => `<?xml version="1.0" encoding="UTF-8"?>
<glyph name="A" format="2">
  <unicode hex="0041"/>
  <advance width="${width}"/>
  <outline>
    <contour>
      <point x="${x}" y="0" type="move"/>
      <point x="${x + 100}" y="0" type="line"/>
    </contour>
  </outline>
</glyph>`

const ufoEntries = (
  ufoId: string,
  x: number,
  width: number
): UfoWorkspaceEntry[] => [
  { relativePath: `${ufoId}/metainfo.plist`, text: EMPTY_PLIST },
  { relativePath: `${ufoId}/fontinfo.plist`, text: EMPTY_PLIST },
  { relativePath: `${ufoId}/glyphs/contents.plist`, text: contentsPlist },
  { relativePath: `${ufoId}/glyphs/A.glif`, text: glif(x, width) },
]

describe('parseDesignspace', () => {
  it('parses axes and sources with locations', () => {
    const ds = parseDesignspace(DESIGNSPACE)
    expect(ds.axes).toHaveLength(1)
    expect(ds.axes[0]).toMatchObject({
      name: 'Weight',
      tag: 'wght',
      minimum: 0,
      default: 0,
      maximum: 100,
    })
    expect(ds.sources.map((s) => s.name)).toEqual(['Light', 'Bold'])
    expect(ds.sources[1].location).toEqual({ Weight: 100 })
  })

  it('parses source layer attributes', () => {
    const ds = parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="Light.ufo" stylename="Light" layer="support.crossbar">
      <location><dimension name="Weight" xvalue="50"/></location>
    </source>
  </sources>
</designspace>`)

    expect(ds.sources[0]).toMatchObject({
      filename: 'Light.ufo',
      name: 'Light',
      layer: 'support.crossbar',
      location: { Weight: 50 },
    })
  })

  it('converts axes to FontAxes', () => {
    const axes = designspaceToFontAxes(parseDesignspace(DESIGNSPACE))
    expect(axes.axes[0]).toMatchObject({
      name: 'Weight',
      tag: 'wght',
      minValue: 0,
      defaultValue: 0,
      maxValue: 100,
    })
  })

  it('preserves discrete axis values', () => {
    const designspace = parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis name="Italic" tag="ital" minimum="0" default="0" maximum="1">
      <values>
        <value value="0"/>
        <value value="1"/>
      </values>
    </axis>
  </axes>
  <sources/>
</designspace>`)

    expect(designspace.axes[0].values).toEqual([0, 1])
    expect(designspaceToFontAxes(designspace).axes[0].values).toEqual([0, 1])

    const xml = serializeDesignspace(designspaceToFontAxes(designspace), [])
    expect(parseDesignspace(xml).axes[0].values).toEqual([0, 1])
  })

  it('reads discrete axes as other apps write them', () => {
    const { axes } = parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis tag="ital" name="Italic" values="0 1" default="0"/>
  </axes>
  <sources/>
</designspace>`)
    expect(axes[0]).toMatchObject({ values: [0, 1], minimum: 0, maximum: 1 })
  })

  it('parses named instances into export instances', () => {
    const ds = parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources/>
  <instances>
    <instance name="Family Regular" familyname="Family" stylename="Regular" filename="Family-Regular.ufo">
      <location><dimension name="Weight" xvalue="40"/></location>
    </instance>
  </instances>
</designspace>`)

    expect(ds.instances?.[0]).toMatchObject({
      name: 'Family Regular',
      familyName: 'Family',
      styleName: 'Regular',
      fileName: 'Family-Regular.ufo',
      location: { Weight: 40 },
    })
    expect(designspaceToExportInstances(ds)[0]).toMatchObject({
      id: 'instance-family-regular',
      name: 'Family Regular',
      familyName: 'Family',
      styleName: 'Regular',
      fileName: 'Family-Regular.ufo',
      location: { Weight: 40 },
      export: true,
    })
  })
})

describe('designspace import choice', () => {
  it('recommends the project-named designspace over incomplete test variants', () => {
    const entries: UfoWorkspaceEntry[] = [
      ...[
        'MutatorSansLightCondensed.ufo',
        'MutatorSansBoldCondensed.ufo',
        'MutatorSansLightWide.ufo',
        'MutatorSansBoldWide.ufo',
      ].map((ufoId) => ({
        relativePath: `${ufoId}/metainfo.plist`,
        text: EMPTY_PLIST,
      })),
      {
        relativePath: 'MutatorSans_missing.designspace',
        text: `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis tag="wdth" name="width" minimum="0" maximum="1000" default="0"/>
    <axis tag="wght" name="weight" minimum="0" maximum="1000" default="0"/>
  </axes>
  <sources>
    <source filename="MutatorSansLightCondensed.ufo"><location><dimension name="width" xvalue="0"/><dimension name="weight" xvalue="0"/></location></source>
    <source filename="MissingMaster.ufo"><location><dimension name="width" xvalue="1000"/><dimension name="weight" xvalue="1000"/></location></source>
  </sources>
</designspace>`,
      },
      {
        relativePath: 'MutatorSans-weight-only.designspace',
        text: `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis tag="wght" name="weight" minimum="0" maximum="1000" default="0"/>
  </axes>
  <sources>
    <source filename="MutatorSansLightCondensed.ufo"><location><dimension name="weight" xvalue="0"/></location></source>
    <source filename="MutatorSansBoldCondensed.ufo"><location><dimension name="weight" xvalue="1000"/></location></source>
  </sources>
</designspace>`,
      },
      {
        relativePath: 'MutatorSans.designspace',
        text: `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis tag="wdth" name="width" minimum="0" maximum="1000" default="0"/>
    <axis tag="wght" name="weight" minimum="0" maximum="1000" default="0"/>
  </axes>
  <sources>
    <source filename="MutatorSansLightCondensed.ufo"><location><dimension name="width" xvalue="0"/><dimension name="weight" xvalue="0"/></location></source>
    <source filename="MutatorSansBoldCondensed.ufo"><location><dimension name="width" xvalue="0"/><dimension name="weight" xvalue="1000"/></location></source>
    <source filename="MutatorSansLightWide.ufo"><location><dimension name="width" xvalue="1000"/><dimension name="weight" xvalue="0"/></location></source>
    <source filename="MutatorSansBoldWide.ufo"><location><dimension name="width" xvalue="1000"/><dimension name="weight" xvalue="1000"/></location></source>
  </sources>
</designspace>`,
      },
    ]

    const candidates = listDesignspaceCandidates(entries, {
      sourceFolderName: 'LettError/mutatorSans',
    })

    expect(candidates[0]).toMatchObject({
      relativePath: 'MutatorSans.designspace',
      recommended: true,
      missingSourceCount: 0,
    })
    expect(
      candidates.find(
        (candidate) =>
          candidate.relativePath === 'MutatorSans_missing.designspace'
      )?.missingSourceCount
    ).toBe(1)
  })

  it('imports the explicitly selected designspace path', async () => {
    const entries: UfoWorkspaceEntry[] = [
      ...ufoEntries('Light.ufo', 10, 500),
      ...ufoEntries('Bold.ufo', 80, 700),
      {
        relativePath: 'Alpha.designspace',
        text: DESIGNSPACE.replaceAll('Weight', 'Alpha'),
      },
      {
        relativePath: 'Beta.designspace',
        text: DESIGNSPACE.replaceAll('Weight', 'Beta'),
      },
    ]

    const imported = await importUfoWorkspaceEntries(entries, {
      title: 'Choice Test',
      sourceFolderName: 'Choice Test',
      designspacePath: 'Beta.designspace',
    })

    expect(imported.fontData.axes?.axes[0].name).toBe('Beta')
    expect(imported.projectSourceData.ufo?.designspacePath).toBe(
      'Beta.designspace'
    )
  })

  it('imports designspace sources from named UFO layers', async () => {
    const entries: UfoWorkspaceEntry[] = [
      ...ufoEntries('Light.ufo', 10, 500),
      {
        relativePath: 'Light.ufo/layercontents.plist',
        text: layercontentsPlist,
      },
      {
        relativePath: 'Light.ufo/glyphs.support.crossbar/contents.plist',
        text: contentsPlist,
      },
      {
        relativePath: 'Light.ufo/glyphs.support.crossbar/A.glif',
        text: glif(40, 560),
      },
      ...ufoEntries('Bold.ufo', 80, 700),
      {
        relativePath: 'Layered.designspace',
        text: `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="Light.ufo" stylename="Light">
      <location><dimension name="Weight" xvalue="0"/></location>
    </source>
    <source filename="Light.ufo" stylename="Light" layer="support.crossbar">
      <location><dimension name="Weight" xvalue="50"/></location>
    </source>
    <source filename="Bold.ufo" stylename="Bold">
      <location><dimension name="Weight" xvalue="100"/></location>
    </source>
  </sources>
</designspace>`,
      },
    ]

    const imported = await importUfoWorkspaceEntries(entries, {
      title: 'Layered',
      sourceFolderName: 'Layered',
      designspacePath: 'Layered.designspace',
    })

    const glyph = imported.fontData.glyphs.A
    const supportLayerId = 'Light · support.crossbar'
    expect(Object.keys(imported.fontData.sources ?? {})).toEqual([
      'Light',
      supportLayerId,
      'Bold',
    ])
    expect(glyph.layers?.Light?.paths[0].nodes[1].x).toBe(110)
    expect(glyph.layers?.[supportLayerId]?.paths[0].nodes[1].x).toBe(140)
    expect(glyph.layers?.[supportLayerId].sourceData?.ufo?.layerId).toBe(
      'support.crossbar'
    )
    expect(glyph.layers?.[supportLayerId].sourceData?.ufo?.glyphDir).toBe(
      'glyphs.support.crossbar'
    )
  })
})

describe('buildMultiMasterFontData', () => {
  const build = () =>
    buildMultiMasterFontData(
      [metadata('sources/Light.ufo'), metadata('sources/Bold.ufo')],
      [
        glyphRecord('sources/Light.ufo', 10, 500),
        glyphRecord('sources/Bold.ufo', 80, 700),
      ],
      parseDesignspace(DESIGNSPACE)
    )

  it('creates one source per designspace source', () => {
    const fontData = build()
    expect(Object.keys(fontData.sources ?? {})).toEqual(['Light', 'Bold'])
    expect(fontData.sources?.Bold.location).toEqual({ Weight: 100 })
    expect(fontData.axes?.axes[0].tag).toBe('wght')
  })

  it('copies designspace instances into export instances', () => {
    const designspace = parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="4.1">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="sources/Light.ufo" name="Light" stylename="Light">
      <location><dimension name="Weight" xvalue="0"/></location>
    </source>
    <source filename="sources/Bold.ufo" name="Bold" stylename="Bold">
      <location><dimension name="Weight" xvalue="100"/></location>
    </source>
  </sources>
  <instances>
    <instance familyname="Fam" stylename="Medium" filename="Fam-Medium.otf">
      <location><dimension name="Weight" xvalue="50"/></location>
    </instance>
  </instances>
</designspace>`)

    const fontData = buildMultiMasterFontData(
      [metadata('sources/Light.ufo'), metadata('sources/Bold.ufo')],
      [
        glyphRecord('sources/Light.ufo', 10, 500),
        glyphRecord('sources/Bold.ufo', 80, 700),
      ],
      designspace
    )

    expect(fontData.exportInstances?.[0]).toMatchObject({
      name: 'Fam Medium',
      familyName: 'Fam',
      styleName: 'Medium',
      fileName: 'Fam-Medium.otf',
      location: { Weight: 50 },
    })
  })

  it('builds one master layer per source with that source content', () => {
    const glyph = build().glyphs.A
    expect(glyph.activeLayerId).toBe('Light')
    expect(glyph.layerOrder).toEqual(['Light', 'Bold'])
    expect(getGlyphLayer(glyph, 'Light')?.paths[0].nodes[0].x).toBe(10)
    expect(getGlyphLayer(glyph, 'Light')?.metrics.width).toBe(500)
    expect(getGlyphLayer(glyph, 'Bold')?.paths[0].nodes[0].x).toBe(80)
    expect(getGlyphLayer(glyph, 'Bold')?.metrics.width).toBe(700)
  })

  it('folds brace sources and bracket rules into canonical layers', () => {
    const designspace = parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="4.1">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="sources/Light.ufo" name="Light" stylename="Light">
      <location><dimension name="Weight" xvalue="0"/></location>
    </source>
    <source filename="sources/Bold.ufo" name="Bold" stylename="Bold">
      <location><dimension name="Weight" xvalue="100"/></location>
    </source>
    <source filename="A-brace.brace.ufo" name="A Brace" stylename="A Brace">
      <location><dimension name="Weight" xvalue="50"/></location>
    </source>
  </sources>
  <rules processing="last">
    <rule name="A.bracket">
      <conditionset>
        <condition name="Weight" minimum="80" maximum="100"/>
      </conditionset>
      <sub name="A" with="A.bracket.bracket"/>
    </rule>
  </rules>
</designspace>`)
    const fontData = buildMultiMasterFontData(
      [
        metadata('sources/Light.ufo'),
        metadata('sources/Bold.ufo'),
        metadata('A-brace.brace.ufo'),
      ],
      [
        glyphRecord('sources/Light.ufo', 10, 500),
        glyphRecord('sources/Bold.ufo', 80, 700),
        glyphRecord('A-brace.brace.ufo', 40, 550),
        {
          ...glyphRecord('sources/Light.ufo', 90, 560),
          glyphName: 'A.bracket.bracket',
          fileName: 'A.bracket.bracket.glif',
        },
      ],
      designspace
    )

    const glyph = fontData.glyphs.A
    expect(fontData.sources).toEqual({
      Light: {
        id: 'Light',
        name: 'Light',
        location: { Weight: 0 },
        ufoId: expect.any(String),
      },
      Bold: {
        id: 'Bold',
        name: 'Bold',
        location: { Weight: 100 },
        ufoId: expect.any(String),
      },
    })
    expect(fontData.glyphs['A.bracket.bracket']).toBeUndefined()
    expect(glyph.layerOrder).toEqual(['Light', 'Bold', 'A Brace', 'bracket'])
    expect(glyph.layers?.['A Brace']).toMatchObject({
      type: 'brace',
      associatedMasterId: 'Light',
      braceLocation: { Weight: 50 },
    })
    expect(glyph.layers?.['A Brace'].metrics.width).toBe(550)
    expect(glyph.layers?.bracket).toMatchObject({
      type: 'bracket',
      associatedMasterId: 'Light',
      bracketAxisRules: { Weight: { min: 80, max: 100 } },
    })
    expect(glyph.layers?.bracket.metrics.width).toBe(560)
  })

  it('points activeLayerId at the default-location source', () => {
    expect(build().glyphs.A.activeLayerId).toBe('Light')
  })
})

describe('resolveSourceRefs (save-path routing)', () => {
  const refs = () =>
    resolveSourceRefs(
      [metadata('sources/Light.ufo'), metadata('sources/Bold.ufo')],
      parseDesignspace(DESIGNSPACE)
    )

  it('maps each source id to its UFO and default layer', () => {
    expect(refs()).toEqual([
      {
        sourceId: 'Light',
        name: 'Light',
        location: { Weight: 0 },
        ufoId: 'sources/Light.ufo',
        layerId: 'public.default',
      },
      {
        sourceId: 'Bold',
        name: 'Bold',
        location: { Weight: 100 },
        ufoId: 'sources/Bold.ufo',
        layerId: 'public.default',
      },
    ])
  })

  it('maps designspace source layers to the named UFO layer', () => {
    const refs = resolveSourceRefs(
      [
        {
          ...metadata('Light.ufo'),
          layers: [
            { layerId: 'public.default', glyphDir: 'glyphs' },
            {
              layerId: 'support.crossbar',
              glyphDir: 'glyphs.support.crossbar',
            },
          ],
        },
      ],
      parseDesignspace(`<?xml version="1.0" encoding="UTF-8"?>
<designspace format="5.0">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="Light.ufo" stylename="Light">
      <location><dimension name="Weight" xvalue="0"/></location>
    </source>
    <source filename="Light.ufo" stylename="Light" layer="support.crossbar">
      <location><dimension name="Weight" xvalue="50"/></location>
    </source>
  </sources>
</designspace>`)
    )

    expect(refs).toEqual([
      {
        sourceId: 'Light',
        name: 'Light',
        location: { Weight: 0 },
        ufoId: 'Light.ufo',
        layerId: 'public.default',
      },
      {
        sourceId: 'Light · support.crossbar',
        name: 'Light · support.crossbar',
        location: { Weight: 50 },
        ufoId: 'Light.ufo',
        layerId: 'support.crossbar',
      },
    ])
  })

  it('resolves the default source by default location', () => {
    expect(
      resolveDefaultSourceRef(refs(), parseDesignspace(DESIGNSPACE))?.sourceId
    ).toBe('Light')
  })
})

describe('serializeDesignspace round-trip', () => {
  it('re-parses to the same axes and source locations', () => {
    const fontData = buildMultiMasterFontData(
      [metadata('sources/Light.ufo'), metadata('sources/Bold.ufo')],
      [
        glyphRecord('sources/Light.ufo', 10, 500),
        glyphRecord('sources/Bold.ufo', 80, 700),
      ],
      parseDesignspace(DESIGNSPACE)
    )
    const xml = serializeDesignspace(
      fontData.axes,
      Object.values(fontData.sources ?? {}).map((source) => ({
        filename: `${source.name}.ufo`,
        name: source.name,
        location: source.location,
      })),
      [],
      [
        {
          id: 'instance-medium',
          name: 'Fam Medium',
          familyName: 'Fam',
          styleName: 'Medium',
          location: { Weight: 50 },
          export: true,
          fileName: 'Fam-Medium.otf',
        },
      ]
    )
    const reparsed = parseDesignspace(xml)
    expect(reparsed.axes[0]).toMatchObject({
      name: 'Weight',
      tag: 'wght',
      minimum: 0,
      default: 0,
      maximum: 100,
    })
    expect(reparsed.sources.map((s) => s.location)).toEqual([
      { Weight: 0 },
      { Weight: 100 },
    ])
    expect(reparsed.instances?.[0]).toMatchObject({
      name: 'Fam Medium',
      familyName: 'Fam',
      styleName: 'Medium',
      fileName: 'Fam-Medium.otf',
      location: { Weight: 50 },
    })
  })
})

describe('canonical multi-master UFO export', () => {
  const fontData = () =>
    buildMultiMasterFontData(
      [metadata('sources/Light.ufo'), metadata('sources/Bold.ufo')],
      [
        glyphRecord('sources/Light.ufo', 10, 500),
        glyphRecord('sources/Bold.ufo', 80, 700),
      ],
      parseDesignspace(DESIGNSPACE)
    )

  it('writes a designspace plus one ufo per source', async () => {
    const blob = await exportCanonicalFontDataAsUfoZip({
      fontData: fontData(),
      projectId: 'canonical-multi-master-basic',
      projectTitle: 'Fam',
      projectSourceFormat: 'glyphs',
    })
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const paths = Object.keys(files)

    expect(paths).toContain('Fam.designspace')
    expect(paths.some((p) => p.startsWith('Light.ufo/'))).toBe(true)
    expect(paths.some((p) => p.startsWith('Bold.ufo/'))).toBe(true)
    expect(paths).toContain('Light.ufo/glyphs/A.glif')
    expect(paths).toContain('Bold.ufo/glyphs/A.glif')

    const designspace = parseDesignspace(strFromU8(files['Fam.designspace']))
    expect(designspace.sources.map((s) => s.filename).sort()).toEqual([
      'Bold.ufo',
      'Light.ufo',
    ])
  })

  it('projects brace layers to sparse sources and bracket layers to rules', async () => {
    const data = fontData()
    data.glyphs.A.layers = {
      ...data.glyphs.A.layers,
      brace: {
        id: 'brace',
        name: 'A Brace',
        type: 'brace',
        associatedMasterId: 'Light',
        braceLocation: { Weight: 50 },
        paths: [
          {
            id: 'brace-path',
            closed: false,
            nodes: [
              {
                id: 'n1',
                kind: 'oncurve',
                segmentType: 'line',
                x: 40,
                y: 0,
              },
              {
                id: 'n2',
                kind: 'oncurve',
                segmentType: 'line',
                x: 140,
                y: 0,
              },
            ],
          },
        ],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 550, lsb: 40, rsb: 410 },
      },
      bracket: {
        id: 'bracket',
        name: 'A Bracket',
        type: 'bracket',
        associatedMasterId: 'Light',
        bracketAxisRules: { Weight: { min: 80, max: 100 } },
        paths: [
          {
            id: 'bracket-path',
            closed: false,
            nodes: [
              {
                id: 'n1',
                kind: 'oncurve',
                segmentType: 'line',
                x: 90,
                y: 0,
              },
              {
                id: 'n2',
                kind: 'oncurve',
                segmentType: 'line',
                x: 190,
                y: 0,
              },
            ],
          },
        ],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 560, lsb: 90, rsb: 370 },
      },
    }
    data.glyphs.A.layerOrder = [
      ...(data.glyphs.A.layerOrder ?? []),
      'brace',
      'bracket',
    ]

    const blob = await exportCanonicalFontDataAsUfoZip({
      fontData: data,
      projectId: 'canonical-multi-master-special-layers',
      projectTitle: 'Fam',
      projectSourceFormat: 'glyphs',
    })
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const designspaceText = strFromU8(files['Fam.designspace'])
    const designspace = parseDesignspace(designspaceText)

    expect(
      designspace.sources.some((source) =>
        source.filename.includes('brace.ufo')
      )
    ).toBe(true)
    expect(designspace.rules?.[0]).toMatchObject({
      conditions: { Weight: { minimum: 80, maximum: 100 } },
      substitutions: [{ name: 'A', with: 'A.bracket.bracket' }],
    })
    expect(
      Object.keys(files).some((path) =>
        /^.+\.ufo\/glyphs\/.+bracket\.bracket\.glif$/.test(path)
      )
    ).toBe(true)
    expect(
      Object.keys(files).some(
        (path) => path.includes('brace.ufo/glyphs/') && path.endsWith('A.glif')
      )
    ).toBe(true)
  })

  it("each source ufo carries that source's outline", async () => {
    const blob = await exportCanonicalFontDataAsUfoZip({
      fontData: fontData(),
      projectId: 'canonical-multi-master-outlines',
      projectTitle: 'Fam',
      projectSourceFormat: 'glyphs',
    })
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    expect(strFromU8(files['Light.ufo/glyphs/A.glif'])).toContain('x="10"')
    expect(strFromU8(files['Bold.ufo/glyphs/A.glif'])).toContain('x="80"')
  })
})

describe('per-master kerning import', () => {
  const designspaceXml = `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="4.1">
  <axes>
    <axis name="Weight" tag="wght" minimum="0" default="0" maximum="100"/>
  </axes>
  <sources>
    <source filename="sources/Light.ufo" name="Light" stylename="Light">
      <location><dimension name="Weight" xvalue="0"/></location>
    </source>
    <source filename="sources/Bold.ufo" name="Bold" stylename="Bold">
      <location><dimension name="Weight" xvalue="100"/></location>
    </source>
  </sources>
</designspace>`

  it('keeps each master its own pairs and merges groups by id', () => {
    const light = {
      ...metadata('sources/Light.ufo'),
      groups: { 'public.kern1.round': ['A'] },
      kerning: { A: { A: -20 } },
    }
    const bold = {
      ...metadata('sources/Bold.ufo'),
      groups: {
        'public.kern1.round': ['A'],
        'public.kern2.flat': ['A'],
      },
      kerning: { A: { A: -60 }, 'public.kern1.round': { A: -10 } },
    }
    const fontData = buildMultiMasterFontData(
      [light, bold],
      [
        glyphRecord('sources/Light.ufo', 10, 500),
        glyphRecord('sources/Bold.ufo', 80, 700),
      ],
      parseDesignspace(designspaceXml)
    )

    // Default (Light) pairs are canonical.
    expect(fontData.kerningPairs).toHaveLength(1)
    expect(fontData.kerningPairs?.[0].value).toBe(-20)
    // Bold keeps its own values.
    const boldPairs = fontData.kerningPairsByMaster?.Bold ?? []
    expect(boldPairs.map((pair) => pair.value).sort()).toEqual(
      [-60, -10].sort()
    )
    // Groups merged across masters without duplicating shared ids.
    const groupIds = (fontData.kerningGroups ?? []).map((group) => group.id)
    expect(groupIds).toContain('public.kern1.round')
    expect(groupIds).toContain('public.kern2.flat')
    expect(groupIds.filter((id) => id === 'public.kern1.round')).toHaveLength(1)
  })
})
