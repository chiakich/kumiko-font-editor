import type { GlyphGeometrySample } from '@/lib/qualityCheck/glyphSampling'
import type { PartSpacingAxis } from '@/lib/qualityCheck/partSpacingMetrics'
import {
  buildRobustStat,
  glyphComplexity,
  radarZScore,
} from '@/lib/qualityCheck/radarStatistics'
import type {
  RadarDimension,
  RadarRobustStat,
} from '@/lib/qualityCheck/radarTypes'

export type SamePartMeasure = 'stroke' | 'edge' | 'place' | 'size'

interface PartMeasurement {
  measure: SamePartMeasure
  axis: PartSpacingAxis
  index: number
  part: string
  value: number
}

interface PartOccurrence {
  character: string
  complexity: number
  value: number
}

interface SamePartGroup {
  /** How the part changes as the rest of the glyph gets busier */
  slope: number
  stat: RadarRobustStat
  exemplars: string[]
}

export type SamePartGroups = Map<string, SamePartGroup>

export interface SamePartDeviation extends PartMeasurement {
  dimension: RadarDimension
  median: number
  p10: number
  p90: number
  zScore: number
  peerCharacters: string[]
}

const MIN_OCCURRENCES = 12
const MAX_EXEMPLARS = 5
// Interlocking parts cannot be told apart reliably.
const MAX_OVERLAP = 0.05
// A part that is drawn in many sizes in this font has no usual shape.
const MAX_SPREAD = 3.8
// Beyond this, it is drawn differently on purpose or was split wrongly.
const DIFFERENT_SHAPE_Z = 2.5
const Z_OFFSET = 0.5

const DIMENSIONS: Record<SamePartMeasure, RadarDimension> = {
  stroke: 'ink',
  edge: 'boundary',
  place: 'balance',
  size: 'proportion',
}

// Calibrated on commercial fonts: this much variation is normal.
const FLOORS: Record<SamePartMeasure, number> = {
  stroke: 0.0015,
  edge: 0.01,
  place: 0.01,
  size: 0.012,
}

const groupKey = ({ axis, index, part, measure }: PartMeasurement) =>
  `${axis}:${index}:${part}:${measure}`

const measureParts = ({
  partSpacing,
  advance,
}: GlyphGeometrySample): PartMeasurement[] => {
  if (
    !partSpacing?.partBounds ||
    !partSpacing.strokeWidths ||
    partSpacing.gapRatio <= 0 ||
    partSpacing.overlapRatio > MAX_OVERLAP
  ) {
    return []
  }
  const { axis, firstCharacter, secondCharacter, partBounds, strokeWidths } =
    partSpacing
  return partBounds.flatMap((bounds, index) => {
    const [start, end, edge] =
      axis === 'horizontal'
        ? [
            bounds.yMin,
            bounds.yMax,
            index === 0 ? bounds.xMin : advance - bounds.xMax,
          ]
        : [bounds.xMin, bounds.xMax, index === 0 ? bounds.yMax : bounds.yMin]
    const values: [SamePartMeasure, number][] = [
      ['stroke', strokeWidths[index]],
      ['edge', edge],
      ['place', (start + end) / 2],
      ['size', end - start],
    ]
    return values.map(([measure, value]) => ({
      measure,
      axis,
      index,
      part: index === 0 ? firstCharacter : secondCharacter,
      value,
    }))
  })
}

const medianOf = (values: number[]) => buildRobustStat(values)?.median ?? 0

const slopeOf = (occurrences: PartOccurrence[]) => {
  const sorted = [...occurrences].sort(
    (left, right) => left.complexity - right.complexity
  )
  const third = Math.floor(sorted.length / 3)
  const simple = sorted.slice(0, third)
  const busy = sorted.slice(-third)
  const differenceOf = (key: 'value' | 'complexity') =>
    medianOf(busy.map((entry) => entry[key])) -
    medianOf(simple.map((entry) => entry[key]))
  const run = differenceOf('complexity')
  return run > 0 ? differenceOf('value') / run : 0
}

export const buildSamePartGroups = (
  samples: GlyphGeometrySample[],
  unitsPerEm: number
): SamePartGroups => {
  const occurrencesByKey = new Map<string, PartOccurrence[]>()
  for (const sample of samples) {
    const complexity = glyphComplexity(sample, unitsPerEm)
    for (const measurement of measureParts(sample)) {
      const key = groupKey(measurement)
      const occurrences = occurrencesByKey.get(key) ?? []
      occurrences.push({
        character: sample.character,
        complexity,
        value: measurement.value,
      })
      occurrencesByKey.set(key, occurrences)
    }
  }

  const groups: SamePartGroups = new Map()
  for (const [key, occurrences] of occurrencesByKey) {
    if (occurrences.length < MIN_OCCURRENCES) {
      continue
    }
    const slope = slopeOf(occurrences)
    const adjusted = occurrences.map(({ character, complexity, value }) => ({
      character,
      value: value - slope * complexity,
    }))
    const stat = buildRobustStat(adjusted.map(({ value }) => value))
    if (!stat) {
      continue
    }
    const distance = ({ value }: { value: number }) =>
      Math.abs(value - stat.median)
    groups.set(key, {
      slope,
      stat,
      exemplars: adjusted
        .sort((left, right) => distance(left) - distance(right))
        .slice(0, MAX_EXEMPLARS + 1)
        .map(({ character }) => character),
    })
  }
  return groups
}

/** Parts that differ from the same part in the other glyphs of the font. */
export const findSamePartDeviations = (
  sample: GlyphGeometrySample,
  groups: SamePartGroups,
  unitsPerEm: number
): SamePartDeviation[] => {
  const complexity = glyphComplexity(sample, unitsPerEm)
  const compared = measureParts(sample).flatMap((measurement) => {
    const group = groups.get(groupKey(measurement))
    if (!group) {
      return []
    }
    const offset = group.slope * complexity
    const floor = FLOORS[measurement.measure] * unitsPerEm
    const zScore = radarZScore(measurement.value - offset, group.stat, floor)
    return [{ measurement, group, offset, floor, zScore }]
  })
  const isUnusual = ({ index }: PartMeasurement) =>
    compared.some(
      ({ measurement, zScore }) =>
        measurement.measure === 'size' &&
        measurement.index === index &&
        Math.abs(zScore) >= DIFFERENT_SHAPE_Z
    )
  return compared.flatMap(({ measurement, group, offset, floor, zScore }) => {
    const { stat, exemplars } = group
    if (
      measurement.measure === 'size' ||
      stat.p90 - stat.p10 > MAX_SPREAD * floor ||
      isUnusual(measurement)
    ) {
      return []
    }
    return [
      {
        ...measurement,
        dimension: DIMENSIONS[measurement.measure],
        median: stat.median + offset,
        p10: stat.p10 + offset,
        p90: stat.p90 + offset,
        zScore: Math.sign(zScore) * Math.max(0, Math.abs(zScore) - Z_OFFSET),
        peerCharacters: exemplars
          .filter((character) => character !== sample.character)
          .slice(0, MAX_EXEMPLARS),
      },
    ]
  })
}
