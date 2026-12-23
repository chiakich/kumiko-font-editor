import type { PathData } from '@/domain'
import { getNodeSegmentType } from '@/domain/glyphGeometry'
import { readContour } from '@/lib/curves/contour'
import {
  readPathCorners,
  readRoundingKind,
} from '@/lib/corners/editGlyphCorners'
import { findRoundings, readOutline } from '@/lib/corners/findRoundings'
import { makeInkTest } from '@/lib/corners/ink'
import { expandQuadratics, RADIANS } from '@/lib/corners/outline'

export interface CornerSample {
  sharpOuter: number
  sharpInner: number
  sharpBend: number
  // Radii of the corners with a straight or flat piece on both sides.
  outer: number[]
  inner: number[]
  bend: number[]
  // Radii of strokes that end in a half circle, by corner.
  halfCircles: number[]
  quadratic: number
  cubic: number
}

export interface CornerMeasure {
  // Null where corners are usually sharp.
  outer: number | null
  // Also known where most inner corners are sharp but some are round.
  inner: number | null
  roundsInner: boolean
  // The bends of 口 are often round where the crossing of 十 is sharp.
  bend: number | null
  roundsBend: boolean
  hasRoundEnds: boolean
  curveKind: 'cubic' | 'quadratic' | null
}

// Others are bends of a stroke rather than corners.
const CORNER_TURN = 50 * RADIANS
const MAX_SHARE_OF_EM = 0.12
const FEWEST = 8
// Strokes differ in width, and the end of every one is to become round.
const WIDE_END = 0.9

export const getLargestCorner = (unitsPerEm: number) =>
  unitsPerEm * MAX_SHARE_OF_EM

export const sampleCorners = (
  paths: PathData[],
  unitsPerEm: number
): CornerSample => {
  const hasInk = makeInkTest(paths)
  const sample: CornerSample = {
    sharpOuter: 0,
    sharpInner: 0,
    sharpBend: 0,
    outer: [],
    inner: [],
    bend: [],
    halfCircles: [],
    quadratic: 0,
    cubic: 0,
  }
  for (const path of paths) {
    for (const node of path.nodes) {
      const type = getNodeSegmentType(node)
      if (type === 'quadratic') sample.quadratic += 1
      if (type === 'cubic') sample.cubic += 1
    }
    const read = path.closed ? readContour(path) : null
    if (!read?.segments.length) continue
    const outline = readOutline(expandQuadratics(read).contour)
    for (const { kind } of readPathCorners(outline, hasInk, CORNER_TURN)) {
      if (kind === 'outer') sample.sharpOuter += 1
      if (kind === 'inner') sample.sharpInner += 1
      if (kind === 'bend') sample.sharpBend += 1
    }
    const maxRadius = getLargestCorner(unitsPerEm)
    for (const rounding of findRoundings(outline, { maxRadius })) {
      if (Math.abs(rounding.turn) < CORNER_TURN) continue
      const kind = readRoundingKind(outline, rounding, hasInk)
      if (kind === 'joint') continue
      const radii =
        kind !== 'outer'
          ? sample[kind]
          : rounding.isHalfCircle
            ? sample.halfCircles
            : sample.outer
      for (let corner = 0; corner < rounding.corners; corner += 1) {
        radii.push(rounding.radius)
      }
    }
  }
  return sample
}

const readShare = (values: number[], share: number) =>
  values.toSorted((one, other) => one - other)[
    Math.min(values.length - 1, Math.floor(values.length * share))
  ]!

const readMiddle = (values: number[]) =>
  values.length >= FEWEST ? Math.round(readShare(values, 0.5)) : null

export const summarizeCorners = (samples: CornerSample[]): CornerMeasure => {
  const sum = (
    key: 'sharpOuter' | 'sharpInner' | 'sharpBend' | 'quadratic' | 'cubic'
  ) => samples.reduce((total, sample) => total + sample[key], 0)
  const join = (key: 'outer' | 'inner' | 'bend' | 'halfCircles') =>
    samples.flatMap((sample) => sample[key])
  const isUsual = (count: number, sharp: number) =>
    count >= FEWEST && count > sharp
  const [outer, inner, bend, halfCircles] = [
    join('outer'),
    join('inner'),
    join('bend'),
    join('halfCircles'),
  ]
  const quadratic = sum('quadratic')
  const cubic = sum('cubic')
  const all = outer.length + halfCircles.length
  const hasRoundEnds =
    halfCircles.length >= FEWEST && halfCircles.length >= all / 4
  const readOuter = () => {
    if (!hasRoundEnds) return readShare(outer, 0.5)
    // Ends become half circles at any radius from here on, so the radius of the
    // bends is right for both.
    const widest = readShare(halfCircles, WIDE_END)
    const bends = outer.filter((radius) => radius > widest)
    return bends.length >= Math.max(FEWEST, all / 20)
      ? readShare(bends, 0.5)
      : widest
  }
  return {
    outer: isUsual(all, sum('sharpOuter')) ? Math.round(readOuter()) : null,
    inner: readMiddle(inner),
    roundsInner: isUsual(inner.length, sum('sharpInner')),
    bend: readMiddle(bend),
    roundsBend: isUsual(bend.length, sum('sharpBend')),
    hasRoundEnds,
    curveKind:
      quadratic + cubic === 0
        ? null
        : quadratic > cubic
          ? 'quadratic'
          : 'cubic',
  }
}
