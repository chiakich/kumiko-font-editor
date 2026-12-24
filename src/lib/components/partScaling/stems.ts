import { type PathData } from '@/domain'
import {
  type Point,
  type Span,
  readOutline,
  castRay,
  AXIS_ALIGNED,
} from '@/lib/components/partScaling/outline'

export interface StemWidths {
  // Thickness of vertical strokes, measured along x, and of horizontal ones.
  x: number
  y: number
}

const weightedMedian = (items: Array<{ value: number; weight: number }>) => {
  const sorted = [...items].sort((left, right) => left.value - right.value)
  const half = sorted.reduce((sum, { weight }) => sum + weight, 0) / 2
  let sum = 0
  for (const { value, weight } of sorted) {
    sum += weight
    if (sum >= half) {
      return value
    }
  }
  return null
}

// Past this the shorter side of a stroke was taken for its thickness.
const MAX_STEM_CONTRAST = 4.5

const MAX_STEM_VARIATION = 1.9

export const medianSize = (spans: Span[]) =>
  weightedMedian(
    spans.map(({ size, edge }) => ({ value: size, weight: edge.length }))
  )

export const stemWidthsOf = (inkSpans: Span[]): StemWidths | null => {
  const overall = medianSize(inkSpans)
  if (!overall) {
    return null
  }
  let x =
    medianSize(
      inkSpans.filter(({ edge }) => Math.abs(edge.normal.x) >= AXIS_ALIGNED)
    ) ?? overall
  let y =
    medianSize(
      inkSpans.filter(({ edge }) => Math.abs(edge.normal.y) >= AXIS_ALIGNED)
    ) ?? overall
  if (x > y * MAX_STEM_CONTRAST) {
    x = overall > y * MAX_STEM_CONTRAST ? y : overall
  } else if (y > x * MAX_STEM_CONTRAST) {
    y = overall > x * MAX_STEM_CONTRAST ? x : overall
  }
  return { x, y }
}

export const blendByDirection = (normal: Point, x: number, y: number) =>
  normal.x * normal.x * x + normal.y * normal.y * y

export const isStem = ({ size, edge }: Span, stems: StemWidths) =>
  size <= MAX_STEM_VARIATION * blendByDirection(edge.normal, stems.x, stems.y)

export const countNodes = (paths: PathData[]) =>
  paths.reduce((sum, { nodes }) => sum + nodes.length, 0)

// Every edge looks for the one facing it, so the time grows with the square.
const MAX_MEASURED_NODES = 1500

export const measureStemWidths = (paths: PathData[]): StemWidths | null => {
  if (countNodes(paths) > MAX_MEASURED_NODES) {
    return null
  }
  const { edges } = readOutline(paths.filter((path) => path.closed))
  return stemWidthsOf(edges.flatMap((edge) => castRay(edges, edge, -1) ?? []))
}
