import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { on } from '@/lib/curves/testOutlines'
import { parseCompositionLine } from '@/lib/glyph/glyphwikiComposition'

// Characters that a font has already, each made of the parts of 湖.
export const finishedCharacters = Array.from({ length: 120 }, (_, index) =>
  String.fromCodePoint(0x5000 + index)
)

export const compositionLines = [
  '湖\t氵:14,12,70,188:01\t胡:66,10,186,190:01',
  '胡\t古:10,10,100,190:01\t月:105,10,190,190:01',
  '司\t一:20,62,140,66:j\t口:47,94,112,142:j',
  ...finishedCharacters.map(
    (character) => `${character}\t氵:14,12,70,188:01\t胡:66,10,186,190:01`
  ),
]

export const compositionMap = new Map(
  compositionLines.map((line) => {
    const { target, parts } = parseCompositionLine(line)!
    return [target, parts] as const
  })
)

export const rect = (
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): PathData => ({
  id,
  closed: true,
  nodes: [on(x1, y1), on(x2, y1), on(x2, y2), on(x1, y2)].map(
    (node, index) => ({ ...node, id: `${id}${index}` })
  ),
})

export const water = rect('water', 80, -50, 340, 820)
export const hu = rect('hu', 340, -60, 920, 830)

export const layerOf = (id: string, paths: PathData[]): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

export const glyphOf = (
  character: string,
  layers: Record<string, PathData[]>
): GlyphData => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
  activeLayerId: Object.keys(layers)[0]!,
  layerOrder: Object.keys(layers),
  layers: Object.fromEntries(
    Object.entries(layers).map(([id, paths]) => [id, layerOf(id, paths)])
  ),
})

export const fontOf = (
  glyphs: GlyphData[],
  masterIds = ['light']
): FontData => ({
  unitsPerEm: 1000,
  lineMetricsHorizontalLayout: {
    ascender: { value: 880, zone: 0 },
    descender: { value: -120, zone: 0 },
  } as FontData['lineMetricsHorizontalLayout'],
  glyphOrder: glyphs.map(({ id }) => id),
  glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
  axes: {
    axes: [
      {
        name: 'Weight',
        tag: 'wght',
        label: 'Weight',
        minValue: 0,
        defaultValue: 0,
        maxValue: 100,
      },
    ],
    mappings: [],
  },
  sources: Object.fromEntries(
    masterIds.map((id, index) => [
      id,
      { id, name: id, location: { Weight: index * 100 } },
    ])
  ),
})

// Shares its outlines, which tests do not change.
export const listFinished = (
  layers: Record<string, PathData[]> = { light: [water, hu] }
) => finishedCharacters.map((character) => glyphOf(character, layers))
