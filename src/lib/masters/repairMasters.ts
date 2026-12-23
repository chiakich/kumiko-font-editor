import type { GlyphLayerData, PathData } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { writeContour, type Contour } from '@/lib/curves/contour'
import { assignRows } from '@/lib/masters/assign'
import {
  fitContour,
  meetKinds,
  readOwnContour,
  reverseContour,
  rotateContour,
  type ContourFit,
} from '@/lib/masters/contourFit'

export interface MasterChange {
  layerId: string
  hasNewOrder: boolean
  // How many contours or points.
  starts: number
  directions: number
  added: number
  curved: number
  copied: number
}

export interface MasterRepair {
  // Copying asks for more work, as the strokes keep the weight they had.
  kind: 'align' | 'copy'
  paths: Record<string, PathData[]>
  changes: MasterChange[]
}

const NEAR = 0.15
// Contours that lie this far apart are not the same one.
const APART = 0.3
const LIMITLESS = 1e6

const makeChange = (layerId: string): MasterChange => ({
  layerId,
  hasNewOrder: false,
  starts: 0,
  directions: 0,
  added: 0,
  curved: 0,
  copied: 0,
})

const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0)

const measureArea = ({ nodes }: PathData) =>
  sum(
    nodes.map(({ x, y }, index) => {
      const next = nodes[(index + 1) % nodes.length]!
      return x * next.y - next.x * y
    })
  ) / 2

const boxOf = (paths: PathData[]) => {
  let box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { nodes } of paths) {
    for (const { x, y } of nodes) {
      box = [
        Math.min(box[0]!, x),
        Math.min(box[1]!, y),
        Math.max(box[2]!, x),
        Math.max(box[3]!, y),
      ]
    }
  }
  return box
}

interface Frame {
  left: number
  bottom: number
  width: number
  height: number
}

const frameOf = (paths: PathData[]): Frame => {
  const [left, bottom, right, top] = boxOf(paths) as [
    number,
    number,
    number,
    number,
  ]
  const least = Math.max(right - left, top - bottom) / 2 || 1
  return {
    left,
    bottom,
    width: Math.max(right - left, least),
    height: Math.max(top - bottom, least),
  }
}

const compareContours = (
  rows: PathData[],
  columns: PathData[],
  frame = frameOf(rows),
  columnFrame = frameOf(columns)
) => {
  const describe = (
    path: PathData,
    { left, bottom, width, height }: Frame
  ) => ({
    box: boxOf([path]).map((edge, at) =>
      at % 2 === 0 ? (edge - left) / width : (edge - bottom) / height
    ),
    isLeft: measureArea(path) > 0,
    count: path.nodes.length,
    closed: path.closed,
  })
  const others = columns.map((path) => describe(path, columnFrame))
  return rows.map((path) => {
    const one = describe(path, frame)
    return others.map((other) => {
      if (one.closed !== other.closed) return LIMITLESS
      const gaps = one.box.map((edge, at) => edge - other.box[at]!)
      return (
        Math.sqrt(sum(gaps.map((gap) => gap * gap)) / 4) +
        // The inside of a thin stroke is as near to the outside of a heavy one.
        (one.isLeft === other.isLeft ? 0 : 0.2) +
        (one.count === other.count ? 0 : 0.05)
      )
    })
  })
}

// The contour of `own` for each of `base`. Null keeps the order.
const findOrder = (base: PathData[], own: PathData[]): number[] | null => {
  const costs = compareContours(base, own)
  const best = assignRows(costs)
  const moved = best.flatMap((column, row) => (column === row ? [] : [row]))
  if (moved.length === 0) return null
  const now = sum(moved.map((row) => costs[row]![row]!))
  const then = sum(moved.map((row) => costs[row]![best[row]!]!))
  const isClear =
    moved.every((row) => costs[row]![best[row]!]! < NEAR) &&
    then < now * 0.5 &&
    (now - then) / moved.length > 0.1
  return isClear ? best : null
}

const isInside = ({ x, y }: { x: number; y: number }, { nodes }: PathData) => {
  let isIn = false
  nodes.forEach((node, index) => {
    const next = nodes[(index + 1) % nodes.length]!
    if (
      node.y > y !== next.y > y &&
      x < ((next.x - node.x) * (y - node.y)) / (next.y - node.y) + node.x
    ) {
      isIn = !isIn
    }
  })
  return isIn
}

// Whether a contour runs as its place among the others asks for; to follow one
// that does not would fill a counter.
const runsRight = (paths: PathData[], index: number) => {
  const closed = paths.filter((path) => path.closed)
  const path = paths[index]!
  if (!path.closed) return true
  const largest = closed.toSorted(
    (a, b) => Math.abs(measureArea(b)) - Math.abs(measureArea(a))
  )[0]!
  const depth = closed.filter(
    (other) => other !== path && isInside(path.nodes[0]!, other)
  ).length
  const isOuterLeft = measureArea(largest) > 0
  return (
    measureArea(path) > 0 === (depth % 2 === 0 ? isOuterLeft : !isOuterLeft)
  )
}

interface AlignedContour {
  paths: PathData[]
  // By master.
  changes: Array<
    Pick<MasterChange, 'starts' | 'directions' | 'added' | 'curved'>
  >
}

const alignContour = (
  masters: PathData[][],
  index: number
): AlignedContour | null => {
  const own = masters.map((paths) => paths[index]!)
  const contours = own.map(readOwnContour)
  if (!contours.every((contour) => contour !== null)) return null
  const richest = Math.max(...contours.map(({ knots }) => knots.length))
  const template = contours.find(({ knots }) => knots.length === richest)!
  const fits: ContourFit[] = []
  for (const contour of contours) {
    const fit =
      contour === template
        ? { contour, start: 0, isReversed: false, added: 0 }
        : fitContour(template, contour)
    if (!fit) return null
    fits.push(fit)
  }
  const base = fits[0]!
  const isTurned = fits.some(({ isReversed }) => isReversed !== base.isReversed)
  if (isTurned && !runsRight(masters[0]!, index)) return null
  const met = meetKinds(fits.map(({ contour }) => contour))
  if (!met) return null
  const count = template.knots.length
  // Where the first point of the default master is, all others begin as well.
  const turn = (contour: Contour) => {
    const rotated = rotateContour(contour, base.start)
    return base.isReversed ? reverseContour(rotated) : rotated
  }
  // UFO files may begin with the handles that lead to the first point.
  const { nodes } = own[0]!
  const paths = met.contours.map((contour, master) =>
    writeContour({
      ...turn(contour),
      path: { ...own[master]!, nodes },
    })
  )
  const settled = paths.map((path, master) =>
    isSamePath(path, own[master]!) ? own[master]! : path
  )
  return {
    paths: settled,
    changes: fits.map(({ start, isReversed, added }, master) => ({
      starts: Number(
        (start - base.start + count) % count !== 0 ||
          (settled[master] !== own[master] &&
            settled[master]!.nodes[0]!.id !== own[master]!.nodes[0]!.id &&
            isReversed === base.isReversed)
      ),
      directions: Number(isReversed !== base.isReversed),
      added,
      curved: met.curved[master]!,
    })),
  }
}

const isSamePath = (one: PathData, other: PathData) =>
  one.nodes.length === other.nodes.length &&
  one.nodes.every((node, index) => {
    const own = other.nodes[index]!
    return (
      node.id === own.id &&
      (node.kind === 'offcurve' ||
        (own.kind === 'oncurve' &&
          (node.segmentType ?? 'line') === (own.segmentType ?? 'line')))
    )
  })

const isEmptyChange = (change: MasterChange) =>
  Object.values({ ...change, layerId: null }).every((value) => !value)

const finish = (
  kind: MasterRepair['kind'],
  layers: GlyphLayerData[],
  paths: PathData[][],
  changes: MasterChange[]
): MasterRepair | null => {
  const changed = changes.filter((change) => !isEmptyChange(change))
  if (changed.length === 0) return null
  return {
    kind,
    paths: Object.fromEntries(
      changed.map(({ layerId }) => {
        const at = layers.findIndex(({ id }) => id === layerId)
        return [layerId, paths[at]!]
      })
    ),
    changes: changed,
  }
}

const alignMasters = (layers: GlyphLayerData[]): MasterRepair | null => {
  const changes = layers.map(({ id }) => makeChange(id))
  const masters = layers.map(({ paths }, master) => {
    const order = master > 0 ? findOrder(layers[0]!.paths, paths) : null
    changes[master]!.hasNewOrder = order !== null
    return order ? order.map((index) => paths[index]!) : [...paths]
  })
  const gaps = masters.map((paths) => compareContours(masters[0]!, paths))
  masters[0]!.forEach((_, index) => {
    if (gaps.some((costs) => costs[index]![index]! > APART)) return
    const aligned = alignContour(masters, index)
    aligned?.paths.forEach((path, master) => {
      masters[master]![index] = path
      const change = changes[master]!
      const { starts, directions, added, curved } = aligned.changes[master]!
      change.starts += starts
      change.directions += directions
      change.added += added
      change.curved += curved
    })
  })
  return finish('align', layers, masters, changes)
}

const copyPath = (path: PathData): PathData => ({
  ...path,
  id: generateId('path'),
  // Identifiers may be taken in the other master.
  identifier: undefined,
  nodes: path.nodes.map((node) => ({
    ...node,
    id: generateId('node'),
    identifier: undefined,
  })),
})

const copyMissing = (layers: GlyphLayerData[]): MasterRepair | null => {
  const most = Math.max(...layers.map(({ paths }) => paths.length))
  const rich = layers.find(({ paths }) => paths.length === most)!
  const changes = layers.map(({ id }) => makeChange(id))
  const results: PathData[][] = []
  for (const [master, { paths }] of layers.entries()) {
    results.push(paths)
    if (paths.length === most) continue
    if (paths.length > 0) {
      const frame = frameOf(rich.paths)
      const costs = compareContours(paths, rich.paths, frame, frame)
      const order = assignRows(costs)
      const isClear = order.every((column, row) => {
        const own = costs[row]![column]!
        return costs[row]!.every(
          (cost, other) =>
            order.includes(other) || (own < 0.2 && cost > own * 1.5 + 0.03)
        )
      })
      if (!isClear) return null
      results[master] = rich.paths.map((path, column) => {
        const row = order.indexOf(column)
        return row < 0 ? copyPath(path) : paths[row]!
      })
    } else {
      results[master] = rich.paths.map(copyPath)
    }
    changes[master]!.copied = most - paths.length
  }
  return finish('copy', layers, results, changes)
}

// What can be put right without a guess, the default master first. Shapes stay
// as they are.
export const planMasterRepair = (
  layers: GlyphLayerData[]
): MasterRepair | null => {
  if (layers.length < 2) return null
  const [base] = layers
  if (layers.every(({ paths }) => paths.length === base!.paths.length)) {
    return alignMasters(layers)
  }
  // One that is built from other glyphs lacks no outlines.
  const isAlikeOtherwise = layers.every(
    ({ componentRefs }) => componentRefs.length === base!.componentRefs.length
  )
  return isAlikeOtherwise ? copyMissing(layers) : null
}

// The paths of another master in the order of these, or null when they do not
// clearly belong together.
export const alignPathsTo = (
  base: GlyphLayerData,
  own: GlyphLayerData
): PathData[] | null => {
  if (base.paths.length !== own.paths.length) return null
  const repair = alignMasters([base, own])
  if (repair?.paths[base.id]) return null
  const paths = repair?.paths[own.id] ?? own.paths
  return haveCompatiblePaths(base, { ...own, paths }) ? paths : null
}
