import type { PathData } from '@/domain'
import type { Axis } from '@/lib/curves/bezier'
import {
  acrossOf,
  highOf,
  lowOf,
  median,
  readShape,
  sliceShape,
  type Shape,
  type Slice,
} from '@/lib/spacing/inkSlices'

// few: nothing lies between two others. crowded: no white is left to share.
export type SpacingBlocker = 'few' | 'crowded' | 'unordered'

export type EvenSpacing =
  | { shifts: number[]; blocker: null }
  | { shifts: null; blocker: SpacingBlocker }

interface Station extends Slice {
  shape: number
}

const SAMPLES = 48
const MIN_SAMPLES = 3
// Where a much thicker slice touches another one, a stroke runs across it.
const THICKER = 3
const HALF_UNIT = 0.501

// Lines across the shapes, with some wherever another shape starts or ends.
const listPlaces = (shapes: Shape[], axis: Axis) => {
  const across = acrossOf(axis)
  const ends = [
    ...new Set(
      shapes.flatMap(({ box }) => [lowOf(box, across), highOf(box, across)])
    ),
  ].sort((left, right) => left - right)
  const size = ends.at(-1)! - ends[0]!
  return ends.slice(1).flatMap((end, index) => {
    const start = ends[index]!
    const count = Math.max(
      MIN_SAMPLES,
      Math.ceil(((end - start) / size) * SAMPLES)
    )
    return Array.from(
      { length: count },
      (_, step) => start + ((step + 0.5) / count) * (end - start)
    )
  })
}

const toStations = (slices: Station[]) => {
  const stations: Station[] = []
  for (const slice of [...slices].sort(
    (left, right) => left.from + left.to - right.from - right.to
  )) {
    const last = stations.at(-1)
    if (last?.shape === slice.shape) {
      last.from = Math.min(last.from, slice.from)
      last.to = Math.max(last.to, slice.to)
    } else {
      stations.push({ ...slice })
    }
  }
  return stations
}

const isRow = (stations: Station[]) =>
  stations.slice(1).every((next, index) => {
    const last = stations[index]!
    if (next.from > last.to) return true
    const sizes = [last.to - last.from, next.to - next.from]
    return (
      next.from > last.from &&
      next.to > last.to &&
      Math.max(...sizes) <= THICKER * Math.min(...sizes)
    )
  })

// The first and the last one stay, and so does a frame around others.
const listFixed = (stations: Station[]) => {
  const [first, last] = [stations[0]!.shape, stations.at(-1)!.shape]
  return stations.flatMap(({ shape }, index) =>
    shape === first ||
    shape === last ||
    stations.filter((other) => other.shape === shape).length > 1
      ? [index]
      : []
  )
}

const findRow = (shapes: Shape[], axis: Axis): Station[][] => {
  const rows = new Map<string, Station[][]>()
  for (const at of listPlaces(shapes, axis)) {
    const stations = toStations(
      shapes.flatMap((shape, index) =>
        sliceShape(shape, axis, at).map((slice) => ({ ...slice, shape: index }))
      )
    )
    if (
      stations.length < 3 ||
      listFixed(stations).length === stations.length ||
      !isRow(stations)
    ) {
      continue
    }
    const key = stations.map(({ shape }) => shape).join()
    const row = rows.get(key)
    if (row) row.push(stations)
    else rows.set(key, [stations])
  }
  return [...rows.values()].reduce<Station[][]>(
    (best, row) =>
      row[0]!.length > (best[0]?.length ?? 0) ||
      (row[0]!.length === best[0]?.length && row.length > best.length)
        ? row
        : best,
    []
  )
}

const shareWhite = (row: Station[][]): number[] | null => {
  const stations = row[0]!
  const whites = stations
    .slice(1)
    .map((_, index) =>
      median(row.map((line) => line[index + 1]!.from - line[index]!.to))
    )
  const shifts = stations.map(() => 0)
  const fixed = listFixed(stations)
  for (let index = 1; index < fixed.length; index += 1) {
    const start = fixed[index - 1]!
    const between = whites.slice(start, fixed[index])
    if (between.length < 2) continue
    const share =
      between.reduce((sum, white) => sum + white, 0) / between.length
    if (share < 1) return null
    let shift = 0
    between.slice(0, -1).forEach((white, step) => {
      shift += share - white
      // Half a unit is as near as whole units get.
      shifts[start + step + 1] =
        Math.abs(shift) > HALF_UNIT ? Math.round(shift) : 0
    })
  }
  return shifts
}

// How far each group of contours has to move along the axis so that the white
// between them is the same. Contours that run across the others stay.
export const spaceEvenly = (groups: PathData[][], axis: Axis): EvenSpacing => {
  const shapes = groups.map(readShape)
  const blocked = (blocker: SpacingBlocker): EvenSpacing => ({
    shifts: null,
    blocker,
  })
  const toShifts = (stations: Station[], moves: number[]): EvenSpacing => {
    const shifts = groups.map(() => 0)
    stations.forEach(({ shape }, index) => {
      if (moves[index]) shifts[shape] = moves[index]
    })
    return { shifts, blocker: null }
  }
  const row = shapes.length > 1 ? findRow(shapes, axis) : []
  if (row.length > 0) {
    const moves = shareWhite(row)
    return moves ? toShifts(row[0]!, moves) : blocked('crowded')
  }
  if (shapes.length < 3) return blocked('few')
  // Dots that no single line meets, like those of 彡 far apart.
  const boxes = toStations(
    shapes.map(({ box }, shape) => ({
      shape,
      from: lowOf(box, axis),
      to: highOf(box, axis),
    }))
  )
  const moves = isRow(boxes) ? shareWhite([boxes]) : null
  return moves ? toShifts(boxes, moves) : blocked('unordered')
}
