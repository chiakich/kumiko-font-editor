import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import type { CornerMeasure } from '@/lib/corners/measureCorners'
import {
  areSameOutlines,
  editGlyphCorners,
  listPickedKeys,
  readGlyphCorners,
  type GlyphCornerEdit,
  type GlyphCorners,
} from '@/lib/corners/editGlyphCorners'
import type { CurveSelection } from '@/lib/curves/editGlyphCurves'
import {
  masterKeyOf,
  measureOf,
  type FontCorners,
} from '@/features/common/corners/fontCorners'
import type { CornerSettings } from '@/features/common/corners/cornerSettings'
import type { OutlineEdit } from '@/store/types'

const SMALL_SHARE = 0.01
const SMALLEST_LIMIT = 0.06
const LARGER = 1.3
// Less than this is no arc but a dent.
export const LEAST_RADIUS = 2

// The outline that corners are rounded from, so that one radius after the other
// does not wear them down.
export interface CornerSource {
  glyph: GlyphData
  layer: GlyphLayerData
  selection: CurveSelection | null
}

export interface CornerResult {
  source: CornerSource
  edit: GlyphCornerEdit
  isSharp: boolean
  // By layer.
  paths: Record<string, PathData[]>
  nodeIds: string[]
}

const ratioBetween = (corners: FontCorners, from: string, to: string) => {
  const [one, other] = [corners.get(from)?.outer, corners.get(to)?.outer]
  return one && other ? other / one : 1
}

export const readOffer = (
  corners: FontCorners | null,
  settings: CornerSettings,
  masterKey: string | null,
  unitsPerEm: number
) => {
  const measure = (masterKey && corners?.get(masterKey)) || null
  const usual = measure?.outer ?? null
  const last =
    settings.radius !== null && corners && settings.masterKey && masterKey
      ? settings.radius * ratioBetween(corners, settings.masterKey, masterKey)
      : settings.radius
  const small = Math.max(LEAST_RADIUS, unitsPerEm * SMALL_SHARE)
  return {
    measure,
    usual,
    radius: Math.round(last ?? usual ?? small),
    roundsInner: settings.roundsInner ?? measure?.roundsInner ?? false,
    // Larger arcs in a glyph are bends of a stroke.
    limit: Math.max(
      unitsPerEm * SMALLEST_LIMIT,
      LARGER * (usual ?? 0),
      LARGER * (last ?? 0)
    ),
  }
}

export type CornerOffer = ReturnType<typeof readOffer>

export const readInnerRadius = (
  measure: CornerMeasure | null,
  radius: number
) =>
  measure?.outer && measure.inner
    ? (radius * measure.inner) / measure.outer
    : radius

export const readSourceCorners = (
  { glyph, layer, selection }: CornerSource,
  limit: number,
  unitsPerEm?: number
) => readGlyphCorners(glyph, layer, selection, limit, unitsPerEm)

export interface RoundingWish {
  radius: number
  roundsInner: boolean
  fonts: FontCorners | null
  outlineType: NonNullable<FontData['settings']>['outlineType']
}

export const roundSource = (
  source: CornerSource,
  corners: GlyphCorners,
  { radius, roundsInner, fonts, outlineType }: RoundingWish
): CornerResult => {
  const own = masterKeyOf(source.layer)
  const measure = fonts && measureOf(fonts, source.layer)
  const edit = editGlyphCorners(corners, {
    radiiOf:
      radius < LEAST_RADIUS
        ? null
        : (layer) => {
            const outer =
              radius *
              (fonts ? ratioBetween(fonts, own, masterKeyOf(layer)) : 1)
            const measure = fonts && measureOf(fonts, layer)
            return { outer, inner: readInnerRadius(measure, outer) }
          },
    includesInner: roundsInner,
    fallbackKind: outlineType ?? measure?.curveKind ?? 'cubic',
  })
  return {
    source,
    edit,
    isSharp: radius < LEAST_RADIUS,
    paths:
      edit.paths ??
      Object.fromEntries(corners.layers.map(({ id, paths }) => [id, paths])),
    nodeIds: edit.paths ? edit.nodeIds : listPickedKeys(source.selection),
  }
}

// Null when the glyph looks like that already.
export const toOutlineEdit = (
  { edit, paths, source }: CornerResult,
  now: GlyphData
): OutlineEdit | null => {
  if (!edit.paths && source.glyph.layers === now.layers) return null
  const layers = Object.fromEntries(
    Object.entries(paths).flatMap(([id, to]) => {
      const from = now.layers?.[id]?.paths
      return from && !areSameOutlines(from, to)
        ? [[id, { from, to }] as const]
        : []
    })
  )
  return Object.keys(layers).length > 0 ? { glyphId: now.id, layers } : null
}
