import type { GlyphData, GlyphLayerData, KumikoColor } from '@/domain'
import { canonicalJson } from '@/lib/git/derivedPlistMerge'
import { REVIEW_KEY } from '@/lib/glyph/glyphReview'
import type { PersonalValues } from '@/lib/personal/personalFolder'

const isBackup = ({ type }: GlyphLayerData) => type === 'backup'

// Mine once it differs from what the font says, and from then on: `null` for a
// colour that I took away.
export const takePersonal = (
  glyph: GlyphData,
  before: PersonalValues = {},
  inFont: Pick<GlyphData, 'color'> = {}
): { values: PersonalValues; backups: GlyphLayerData[] } => {
  const { layers = {} } = glyph
  const values = { ...before }
  const take = (field: string, value: unknown, other: unknown = null) => {
    if (
      field in before ||
      canonicalJson(value ?? null) !== canonicalJson(other ?? null)
    ) {
      values[field] = value ?? null
    }
  }
  take('color', glyph.color, inFont.color)
  take('status', glyph.status)
  take('review', glyph.customData?.[REVIEW_KEY])
  const layerColors = Object.values(layers).flatMap((layer) =>
    isBackup(layer) || !layer.color ? [] : [[layer.id, layer.color] as const]
  )
  take(
    'layerColors',
    layerColors.length > 0 ? Object.fromEntries(layerColors) : null
  )
  const order = [
    ...new Set([...(glyph.layerOrder ?? []), ...Object.keys(layers)]),
  ]
  return {
    values,
    backups: order.flatMap((id) =>
      layers[id] && isBackup(layers[id]) ? [layers[id]] : []
    ),
  }
}

// Mine if there is one, otherwise what the font itself says.
export const putPersonal = (
  glyph: GlyphData,
  values: PersonalValues = {},
  backups: GlyphLayerData[] = []
): GlyphData => {
  const next: GlyphData = { ...glyph }
  if (values.color !== undefined) next.color = values.color as KumikoColor
  if (values.status !== undefined) next.status = values.status as number
  if (values.review) {
    next.customData = { ...glyph.customData, [REVIEW_KEY]: values.review }
  }
  const colors = (values.layerColors ?? {}) as Record<string, KumikoColor>
  if (backups.length === 0 && Object.keys(colors).length === 0) return next
  const layers = { ...glyph.layers }
  for (const [id, color] of Object.entries(colors)) {
    if (layers[id]) layers[id] = { ...layers[id], color }
  }
  const added = backups.filter(({ id }) => !layers[id] || isBackup(layers[id]))
  for (const layer of added) layers[layer.id] = layer
  return {
    ...next,
    layers,
    layerOrder: [
      ...new Set([
        ...(glyph.layerOrder ?? Object.keys(glyph.layers ?? {})),
        ...added.map(({ id }) => id),
      ]),
    ],
  }
}
