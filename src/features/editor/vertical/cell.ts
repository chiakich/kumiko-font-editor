import type { FontData, GlyphLayerData } from '@/domain'
import {
  getDefaultVerticalOrigin,
  getLayerVerticalPlace,
} from '@/lib/fontFormats/verticalMetrics'
import type { CellBearings } from '@/sceneView/cellBearings'
import type { VerticalCell } from '@/sceneView/types'

const DEFAULT_UNITS_PER_EM = 1000

type FontLines = Pick<FontData, 'unitsPerEm' | 'lineMetricsHorizontalLayout'>

export const getUnitsPerEm = (fontData: FontLines | null | undefined) =>
  fontData?.unitsPerEm ?? DEFAULT_UNITS_PER_EM

// The room a glyph takes in a column, in its own units.
export const getCell = (
  fontData: FontLines,
  layer: GlyphLayerData
): Pick<VerticalCell, 'top' | 'height'> => {
  const unitsPerEm = getUnitsPerEm(fontData)
  const { advance, origin } = getLayerVerticalPlace(
    layer,
    getDefaultVerticalOrigin(fontData.lineMetricsHorizontalLayout, unitsPerEm),
    unitsPerEm
  )
  return { top: origin, height: advance }
}

export type CellField = 'top' | 'height' | 'bottom'

// Characters share one height, so a side is changed by moving the cell.
export const editCell = (
  cell: Pick<VerticalCell, 'top' | 'height'>,
  bearings: CellBearings | null,
  field: CellField,
  value: number
): Pick<VerticalCell, 'top' | 'height'> => {
  const rounded = Math.round(value)
  if (field === 'height') return { ...cell, height: Math.max(1, rounded) }
  if (!bearings) return cell
  const move =
    field === 'top' ? rounded - bearings.top : bearings.bottom - rounded
  return { ...cell, top: cell.top + move }
}

export const centreCell = (
  cell: Pick<VerticalCell, 'top' | 'height'>,
  bearings: CellBearings
) =>
  editCell(
    cell,
    bearings,
    'top',
    Math.floor((bearings.top + bearings.bottom) / 2)
  )
