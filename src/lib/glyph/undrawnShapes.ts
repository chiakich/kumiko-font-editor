import { getActiveLayer } from '@/domain/glyphLayer'
import { listHintsOnNodes } from '@/lib/fontFormats/glyphsHints'
import type {
  GlyphData,
  GlyphLayerData,
  GlyphSourceData,
  PathData,
} from '@/domain'

// What a Glyphs file can draw with and is not drawn here, or not in that way.
export const UNDRAWN_KINDS = [
  'smart',
  'corner',
  'cap',
  'segment',
  'brush',
  'head',
  'stroke',
  'mask',
  'hidden',
  'picture',
  'curve',
] as const
export type UndrawnKind = (typeof UNDRAWN_KINDS)[number]

type Raw = Record<string, unknown>
type Glyphs = Record<string, GlyphData | undefined>

const MAX_DEPTH = 5
const HINT_KINDS: Record<string, UndrawnKind | undefined> = {
  corner: 'corner',
  cap: 'cap',
  segment: 'segment',
  brush: 'brush',
  head: 'head',
}

const asRecord = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {}
const asList = (value: unknown): Raw[] =>
  Array.isArray(value) ? value.map(asRecord) : []

const readSource = (item: { sourceData?: GlyphSourceData } | undefined) =>
  asRecord(item?.sourceData?.glyphs)
const readFields = (item: { sourceData?: GlyphSourceData } | undefined) =>
  asRecord(readSource(item).fields)

const isOn = (value: unknown) =>
  value !== undefined && value !== null && value !== '' && Number(value) !== 0

const readLook = (value: unknown): UndrawnKind[] => {
  const { strokeWidth, strokeHeight, mask, compositing, hidden } =
    asRecord(value)
  const kinds: UndrawnKind[] = []
  if (isOn(strokeWidth) || isOn(strokeHeight)) kinds.push('stroke')
  if (isOn(mask) || compositing) kinds.push('mask')
  if (isOn(hidden)) kinds.push('hidden')
  return kinds
}

const readLayer = (layer: GlyphLayerData): UndrawnKind[] => {
  const { shapeOrder } = readSource(layer)
  return [
    ...listHintsOnNodes(layer).flatMap(
      ({ type }) => HINT_KINDS[String(type).toLowerCase()] ?? []
    ),
    ...[...layer.paths, ...layer.componentRefs].flatMap((item) =>
      readLook(readFields(item).attr)
    ),
    ...layer.paths.flatMap(({ nodes }) =>
      nodes.some((node) => readSource(node).curve) ? ['curve' as const] : []
    ),
    ...asList(shapeOrder).flatMap((shape) =>
      shape.imagePath || shape.imageURL
        ? ['picture' as const]
        : readLook(shape.attr)
    ),
  ]
}

const knownByLayer = new WeakMap<GlyphLayerData, UndrawnKind[]>()

// Without what its components bring.
export const listOwnUndrawn = (layer: GlyphLayerData): UndrawnKind[] => {
  let known = knownByLayer.get(layer)
  if (!known) {
    known = readLayer(layer)
    knownByLayer.set(layer, known)
  }
  return known
}

const masterOf = (layer: GlyphLayerData) => layer.associatedMasterId ?? layer.id

// Where each axis of a smart glyph is in a layer, and what else it can be.
const listSmartAxes = (glyph: GlyphData, base: GlyphLayerData) => {
  const { partsSettings, axes } = readFields(glyph)
  const layers = Object.values(glyph.layers ?? {}).filter(
    (layer) => masterOf(layer) === masterOf(base)
  )
  const polesOf = (layer: GlyphLayerData) =>
    asRecord(readFields(layer).partSelection)
  // Glyphs takes the top for what the first layer does not say.
  const withPoles = asList(partsSettings).map((axis) => {
    const name = String(axis.name)
    const pole = Number(polesOf(base)[name] ?? 2)
    return {
      name,
      value: Number((pole === 1 ? axis.bottomValue : axis.topValue) ?? 0),
      isVaried: layers.some(
        (layer) => Number(polesOf(layer)[name] ?? pole) !== pole
      ),
    }
  })
  // Glyphs 4 has them after the axes of the font.
  const ownAxes = asList(axes)
  const withPlaces = ownAxes.map((axis, index) => {
    const placeIn = (layer: GlyphLayerData) => {
      const { coordinates } = asRecord(readFields(layer).attr)
      const place = Array.isArray(coordinates)
        ? Number(coordinates.at(index - ownAxes.length))
        : NaN
      return Number.isFinite(place) ? place : Number(axis.default ?? 0)
    }
    const value = placeIn(base)
    return {
      name: String(axis.name),
      value,
      isVaried: layers.some((layer) => placeIn(layer) !== value),
    }
  })
  return withPlaces.length > 0 ? withPlaces : withPoles
}

const isOtherForm = (
  piece: unknown,
  glyph: GlyphData,
  masterId: string | null
) => {
  const values = asRecord(piece)
  const base = getActiveLayer(glyph, masterId)
  if (!base || Object.keys(values).length === 0) return false
  return listSmartAxes(glyph, base).some(
    ({ name, value, isVaried }) =>
      isVaried && values[name] !== undefined && Number(values[name]) !== value
  )
}

const collect = (
  layer: GlyphLayerData,
  glyphs: Glyphs,
  masterId: string | null,
  found: Set<UndrawnKind>,
  depth: number
) => {
  for (const kind of listOwnUndrawn(layer)) found.add(kind)
  if (depth >= MAX_DEPTH) return
  for (const ref of layer.componentRefs) {
    const glyph = glyphs[ref.glyphId]
    const drawn = glyph && getActiveLayer(glyph, masterId)
    if (!glyph || !drawn) continue
    if (isOtherForm(readFields(ref).piece, glyph, masterId)) found.add('smart')
    collect(drawn, glyphs, masterId, found, depth + 1)
  }
}

// What is missing in a character, with all that its components draw. Says
// nothing of what is not loaded.
export const listUndrawnShapes = (
  glyph: GlyphData,
  glyphs: Glyphs
): UndrawnKind[] => {
  const found = new Set<UndrawnKind>()
  for (const layer of Object.values(glyph.layers ?? {})) {
    if (layer.type === 'backup') continue
    collect(layer, glyphs, masterOf(layer), found, 0)
  }
  return UNDRAWN_KINDS.filter((kind) => found.has(kind))
}

// For measuring many characters: rather leaves out one too many.
export const mayMissShapes = (layer: GlyphLayerData) =>
  listOwnUndrawn(layer).length > 0 ||
  layer.componentRefs.some(
    (ref) => Object.keys(asRecord(readFields(ref).piece)).length > 0
  )

const HELPER_NAME = /^[._](corner|cap|segment|brush)\./

// A line with a stroke, and what is set onto a stroke, have to be open.
export const isMeantOpen = (glyphName: string, path: PathData) =>
  HELPER_NAME.test(glyphName) ||
  readLook(readFields(path).attr).includes('stroke')
