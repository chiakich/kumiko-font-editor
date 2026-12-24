// Strokes on the canvas, where a point is known by its number in the glyph.

import type { PathData } from '@/domain'
import {
  parsePointSelection,
  pointSelectionKey,
} from '@/lib/glyph/glyphSelection'
import { along, leftOf } from '@/lib/strokes/sides'
import { getStroke, type Stroke } from '@/lib/strokes/stroke'
import {
  findMiddle,
  listPointIndices,
  listSegments,
  measureLine,
  weightAlong,
  type LinePlace,
} from '@/lib/strokes/strokeLine'
import { distance, pointAt, type Point } from '@/lib/curves/bezier'

export interface ShownStroke {
  pathId: string
  contourIndex: number
  firstPoint: number
  pointCount: number
  // Where the first point was when the stroke was read.
  origin: Point
  stroke: Stroke
}

interface StrokeModel {
  activeToolIdentifier?: string
  canEdit?: boolean
  lockedPathIds?: ReadonlySet<string>
  glyph?: { strokes?: ShownStroke[] }
}

export const listShownStrokes = (paths: PathData[]): ShownStroke[] => {
  const strokes: ShownStroke[] = []
  let firstPoint = 0
  paths.forEach((path, contourIndex) => {
    const stroke = getStroke(path)
    if (stroke) {
      strokes.push({
        pathId: path.id,
        contourIndex,
        firstPoint,
        pointCount: path.nodes.length,
        origin: { x: path.nodes[0]!.x, y: path.nodes[0]!.y },
        stroke,
      })
    }
    firstPoint += path.nodes.length
  })
  return strokes
}

const NO_STROKES: ShownStroke[] = []

// Other tools work on the outline and see all of its points. Locked strokes
// are still there to line up with.
export const getAlignableStrokes = (model: StrokeModel): ShownStroke[] =>
  model.canEdit !== false &&
  (model.activeToolIdentifier === 'pointer' ||
    model.activeToolIdentifier === 'stroke')
    ? (model.glyph?.strokes ?? NO_STROKES)
    : NO_STROKES

export const getEditableStrokes = (model: StrokeModel): ShownStroke[] => {
  const strokes = getAlignableStrokes(model)
  const { lockedPathIds } = model
  return lockedPathIds?.size
    ? strokes.filter(({ pathId }) => !lockedPathIds.has(pathId))
    : strokes
}

export const findStrokeOfPoint = (strokes: ShownStroke[], index: number) =>
  strokes.find(
    ({ firstPoint, pointCount }) =>
      index >= firstPoint && index < firstPoint + pointCount
  )

export const listStrokeKeys = ({ firstPoint, pointCount }: ShownStroke) =>
  Array.from({ length: pointCount }, (_, index) =>
    pointSelectionKey(firstPoint + index)
  )

export const getSelectedStrokes = (
  strokes: ShownStroke[],
  selection: Set<string>
) => {
  if (strokes.length === 0) return strokes
  const indices = parsePointSelection(selection)
  return strokes.filter(({ firstPoint, pointCount }) =>
    indices.some(
      (index) => index >= firstPoint && index < firstPoint + pointCount
    )
  )
}

// The one that can be changed by its centre line.
export const getOnlySelectedStroke = (
  strokes: ShownStroke[],
  selection: Set<string>
) => {
  const selected = getSelectedStrokes(strokes, selection)
  return selected.length === 1 && selection.size <= selected[0]!.pointCount
    ? selected[0]!
    : null
}

// A stroke is selected as a whole or not at all.
export const selectWholeStrokes = (
  strokes: ShownStroke[],
  selection: Set<string>
) => {
  const selected = getSelectedStrokes(strokes, selection)
  return selected.length === 0
    ? selection
    : new Set([...selection, ...selected.flatMap(listStrokeKeys)])
}

const WEIGHT_HANDLE_PIXELS = 20
const BEND_PIXELS = 56

export interface StrokeHandles {
  bends: Array<Point & { segment: number }>
  weights: Array<Point & { side: 1 | -1 }>
  middle: LinePlace
}

export const getStrokeHandles = (
  { line, weight }: Stroke,
  magnification: number
): StrokeHandles => {
  // The middle of the whole line can be a corner.
  const longest = listSegments(line)
    .map(({ from, to }) => line.slice(from, to + 1))
    .reduce((best, part) =>
      measureLine(part) > measureLine(best) + 1 ? part : best
    )
  const middle = findMiddle(longest)
  const half = weightAlong(weight, middle.direction) / 2
  const across = leftOf(middle.direction)
  const reach = Math.max(half, WEIGHT_HANDLE_PIXELS / magnification)
  return {
    middle,
    weights: ([1, -1] as const).map((side) => ({
      ...along(middle, across, reach * side),
      side,
    })),
    bends: listSegments(line).flatMap(({ curve }, segment) =>
      measureLine(
        curve.map(({ x, y }, index) => ({
          x,
          y,
          kind:
            index === 0 || index === curve.length - 1 ? 'oncurve' : 'offcurve',
        }))
      ) *
        magnification >=
      BEND_PIXELS
        ? [{ ...pointAt(curve, 0.5), segment }]
        : []
    ),
  }
}

export type StrokeTarget =
  | { kind: 'point'; index: number }
  | { kind: 'bend'; segment: number }
  | { kind: 'weight'; side: 1 | -1 }

export const findStrokeTarget = (
  stroke: Stroke,
  point: Point,
  reach: number,
  magnification: number
): (StrokeTarget & { away: number }) | null => {
  const { bends, weights } = getStrokeHandles(stroke, magnification)
  const ends = new Set(listPointIndices(stroke.line))
  const targets: Array<{ place: Point; target: StrokeTarget; bias: number }> = [
    ...stroke.line.map((place, index) => ({
      place,
      target: { kind: 'point' as const, index },
      // Where handles lie on their points, the points come first.
      bias: ends.has(index) ? 0 : 0.01,
    })),
    ...bends.map((place) => ({
      place,
      target: { kind: 'bend' as const, segment: place.segment },
      bias: 0.02,
    })),
    ...weights.map((place) => ({
      place,
      target: { kind: 'weight' as const, side: place.side },
      bias: 0.02,
    })),
  ]
  let best: (StrokeTarget & { away: number }) | null = null
  let least = Infinity
  for (const { place, target, bias } of targets) {
    const away = distance(place, point)
    if (away <= reach && away + bias < least) {
      best = { ...target, away }
      least = away + bias
    }
  }
  return best
}

export const isStraightLine = ({ line }: Stroke) => line.length === 2
