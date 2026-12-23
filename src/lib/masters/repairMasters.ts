import type { GlyphLayerData, PathData } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { writeContour, type Contour } from '@/lib/curves/contour'
import { assignRows } from '@/lib/masters/assign'
import { isFilledAlike } from '@/lib/masters/filledShape'
import { drawAlike } from '@/lib/strokes/alikeStrokes'
import {
  drawStroke,
  keepStroke,
  pickOutlineKind,
} from '@/lib/strokes/reshapeStroke'
import { getStroke } from '@/lib/strokes/stroke'
import {
  compareWeights,
  scaleWeight,
  type StrokeWeight,
} from '@/lib/strokes/strokeDefaults'
import {
  fitContour,
  haveMatchingPoints,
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
  // Copying asks for more work, as only strokes with a centre line get the
  // weight of the other master.
  kind: 'align' | 'copy'
  paths: Record<string, PathData[]>
  changes: MasterChange[]
}

const NEAR = 0.15
// To be wary of an order takes less than to change it.
const WARY_NEAR = 0.3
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
const findOrder = (
  base: PathData[],
  own: PathData[],
  near = NEAR
): number[] | null => {
  const costs = compareContours(base, own)
  const best = assignRows(costs)
  const moved = best.flatMap((column, row) => (column === row ? [] : [row]))
  if (moved.length === 0) return null
  const now = sum(moved.map((row) => costs[row]![row]!))
  const then = sum(moved.map((row) => costs[row]![best[row]!]!))
  const isClear =
    moved.every((row) => costs[row]![best[row]!]! < near) &&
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

// An outline and a counter are never the same contour.
const isCounter = (paths: PathData[], index: number) => {
  const path = paths[index]!
  const around = paths.filter(
    (other) => other !== path && other.closed && isInside(path.nodes[0]!, other)
  )
  return around.length % 2 === 1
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
  index: number,
  canTurn: (master: number, index: number) => boolean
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
  const canTurnAll = fits.every(
    ({ isReversed }, master) =>
      isReversed === base.isReversed || canTurn(master, index)
  )
  if (!canTurnAll) return null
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
    keepStroke(
      own[master]!,
      writeContour({
        ...turn(contour),
        path: { ...own[master]!, nodes },
      }).nodes
    )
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

const alignInOrder = (
  layers: GlyphLayerData[],
  ordered: PathData[][],
  changes: MasterChange[],
  canTurn: (master: number, index: number) => boolean
) => {
  const masters = ordered.map((paths) => [...paths])
  const turned = ordered.map((paths) => paths.map(() => false))
  const counts = changes.map((change) => ({ ...change }))
  const gaps = masters.map((paths) => compareContours(masters[0]!, paths))
  masters[0]!.forEach((_, index) => {
    if (gaps.some((costs) => costs[index]![index]! > APART)) return
    const aligned = alignContour(masters, index, canTurn)
    aligned?.paths.forEach((path, master) => {
      masters[master]![index] = path
      const change = counts[master]!
      const { starts, directions, added, curved } = aligned.changes[master]!
      turned[master]![index] = directions > 0
      change.starts += starts
      change.directions += directions
      change.added += added
      change.curved += curved
    })
  })
  return { repair: finish('align', layers, masters, counts), turned }
}

const alignMasters = (layers: GlyphLayerData[]): MasterRepair | null => {
  const changes = layers.map(({ id }) => makeChange(id))
  const ordered = layers.map(({ paths }, master) => {
    const order = master > 0 ? findOrder(layers[0]!.paths, paths) : null
    changes[master]!.hasNewOrder = order !== null
    return order ? order.map((index) => paths[index]!) : paths
  })
  const isSameKind = (master: number, index: number) =>
    isCounter(ordered[0]!, index) === isCounter(ordered[master]!, index)
  // Contours turned one by one may still change what is filled together.
  const canTurn = layers.map(() => true)
  for (;;) {
    const { repair, turned } = alignInOrder(
      layers,
      ordered,
      changes,
      (master, index) => canTurn[master]! && isSameKind(master, index)
    )
    const harmed = ordered.flatMap((paths, master) =>
      turned[master]!.includes(true) && !isFilledAlike(paths, turned[master]!)
        ? [master]
        : []
    )
    if (harmed.length === 0) return repair
    harmed.forEach((master) => {
      canTurn[master] = false
    })
  }
}

const isTurnedAround = (one: PathData, other: PathData) => {
  const [area, otherArea] = [measureArea(one), measureArea(other)]
  return one.closed && other.closed && area * otherArea < 0
}

// Whether the contours and points of two masters with the same structure belong
// together one by one. When in doubt an edit does not follow, so this doubts
// more than a repair, which has to be sure.
export const doPathsMatch = (base: PathData[], own: PathData[]) =>
  base.every(
    (path, index) =>
      !isTurnedAround(path, own[index]!) &&
      haveMatchingPoints(path, own[index]!)
  ) && findOrder(base, own, WARY_NEAR) === null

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

const copyMissing = (
  layers: GlyphLayerData[],
  weights: Record<string, StrokeWeight>
): MasterRepair | null => {
  const most = Math.max(...layers.map(({ paths }) => paths.length))
  const rich = layers.find(({ paths }) => paths.length === most)!
  const changes = layers.map(({ id }) => makeChange(id))
  const kind = pickOutlineKind(rich.paths)
  const results: PathData[][] = []
  for (const [master, { id, paths }] of layers.entries()) {
    const ratio = compareWeights(weights[rich.id], weights[id])
    const copy = (path: PathData) => {
      const stroke = getStroke(path)
      const weight = stroke && scaleWeight(stroke.weight, ratio)
      return copyPath(
        (weight && drawStroke(path, { ...stroke, weight }, kind)) || path
      )
    }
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
        return row < 0 ? copy(path) : paths[row]!
      })
    } else {
      results[master] = rich.paths.map(copy)
    }
    changes[master]!.copied = most - paths.length
  }
  const repair = finish('copy', layers, results, changes)
  if (!repair) return null
  // Another weight can need other points, which all of them get.
  rich.paths.forEach((path, column) => {
    const others = results.map((paths) => paths[column]!)
    const isCopied = layers.some(
      ({ paths }, master) => !paths.includes(others[master]!)
    )
    if (!isCopied) return
    const drawn = drawAlike(
      path,
      others.filter((other) => other !== path),
      kind
    )
    layers.forEach(({ id }, master) => {
      const next = drawn.get(others[master]!)
      if (!next) return
      repair.paths[id] = (repair.paths[id] ?? results[master]!).map((own) =>
        own === others[master] ? next : own
      )
    })
  })
  return repair
}

// What can be put right without a guess, the default master first. Shapes stay
// as they are.
export const planMasterRepair = (
  layers: GlyphLayerData[],
  weights: Record<string, StrokeWeight> = {}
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
  return isAlikeOtherwise ? copyMissing(layers, weights) : null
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
  return haveCompatiblePaths(base, { ...own, paths }) &&
    doPathsMatch(base.paths, paths)
    ? paths
    : null
}
