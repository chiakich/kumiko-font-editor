import type { FontData, GlyphData, GlyphVerticalMetrics } from '@/domain'

export const box = (
  id: string,
  [xMin, yMin, xMax, yMax]: [number, number, number, number]
) => ({
  id,
  closed: true,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], index) => ({
    id: `${id}${index}`,
    x,
    y,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})

interface GlyphOptions {
  character?: string
  width?: number
  vertical?: GlyphVerticalMetrics
  masters?: string[]
  ufoOrigin?: number
}

export const makeGlyph = (
  id: string,
  bounds: [number, number, number, number] | null,
  {
    character,
    width = 1000,
    vertical,
    masters = ['m'],
    ufoOrigin,
  }: GlyphOptions = {}
): GlyphData => ({
  id,
  name: id,
  unicodes: character
    ? [character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')]
    : [],
  activeLayerId: masters[0],
  layerOrder: masters,
  layers: Object.fromEntries(
    masters.map((master) => [
      master,
      {
        id: master,
        name: master,
        type: 'master' as const,
        associatedMasterId: master,
        paths: bounds ? [box('p', bounds)] : [],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width, lsb: 0, rsb: 0 },
        ...(vertical && { verticalMetrics: vertical }),
        ...(ufoOrigin !== undefined && {
          sourceData: { ufo: { lib: { 'public.verticalOrigin': ufoOrigin } } },
        }),
      },
    ])
  ),
})

export const makeFont = (
  glyphs: GlyphData[],
  extra: Partial<FontData> = {}
): FontData => ({
  unitsPerEm: 1000,
  lineMetricsHorizontalLayout: {
    ascender: { value: 880 },
    descender: { value: -120 },
  },
  glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
  glyphOrder: glyphs.map(({ id }) => id),
  ...extra,
})

export const vertRule = (from: string, to: string, isActive = true) =>
  ({
    features: [
      {
        id: 'f',
        tag: 'vert',
        isActive,
        origin: 'manual',
        entries: [
          { id: 'e', script: 'DFLT', language: 'dflt', lookupIds: ['l'] },
        ],
      },
    ],
    lookups: [
      {
        id: 'l',
        name: 'l',
        table: 'GSUB',
        lookupType: 'singleSubst',
        lookupFlag: {},
        editable: true,
        origin: 'manual',
        rules: [
          {
            id: 'r',
            kind: 'singleSubstitution',
            target: { kind: 'glyph', glyph: from },
            replacement: to,
            meta: { origin: 'manual' },
          },
        ],
      },
    ],
    glyphClasses: [],
    markClasses: [],
  }) as unknown as FontData['openTypeFeatures']
