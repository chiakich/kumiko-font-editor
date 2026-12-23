// Changes single strokes of a glyph. A piece is an outline with its holes.

import { isOffCurveNode, type PathData } from '@/domain'
import { findHoleOwners, type Rect } from '@/lib/components/componentAssembly'
import { cutOutline, type CutPoint } from '@/lib/components/outlineCut'
import { fitPart, type PartScalingIssue } from '@/lib/components/partScaling'
import { areasOf, findCrossings } from '@/lib/components/partScaling/checks'
import { readOutline } from '@/lib/components/partScaling/outline'

export interface PointMove {
  // Counted from 0 through all contours of the piece.
  point: number
  x: number
  y: number
}

export interface PieceEdit {
  piece: number
  isRemoved?: boolean
  // Along a line, which leaves two or more pieces.
  cut?: [CutPoint, CutPoint]
  shift?: { x: number; y: number }
  box?: Rect
  points?: PointMove[]
}

export const listPieces = (paths: PathData[]): PathData[][] => {
  const owners = findHoleOwners(paths)
  return paths
    .filter((path) => !owners.has(path))
    .map((outline) => [
      outline,
      ...paths.filter((path) => owners.get(path) === outline),
    ])
}

const shiftPaths = (paths: PathData[], { x, y }: { x: number; y: number }) =>
  paths.map((path) => ({
    ...path,
    nodes: path.nodes.map((node) => ({
      ...node,
      x: Math.round(node.x + x),
      y: Math.round(node.y + y),
    })),
  }))

// Handles go along with their points, unless they are moved themselves.
const movePoints = (piece: PathData[], moves: PointMove[]) => {
  const wanted = new Map(moves.map((move) => [move.point, move]))
  let first = 0
  return piece.map((path) => {
    const start = first
    first += path.nodes.length
    const shiftOf = (index: number) => {
      const node = path.nodes[index]!
      const move = wanted.get(start + index)
      return move ? { x: move.x - node.x, y: move.y - node.y } : { x: 0, y: 0 }
    }
    return {
      ...path,
      nodes: path.nodes.map((node, index) => {
        const count = path.nodes.length
        const anchors = [(index + count - 1) % count, (index + 1) % count]
          .filter((other) => !isOffCurveNode(path.nodes[other]!))
          .map(shiftOf)
        const isLed =
          isOffCurveNode(node) &&
          !wanted.has(start + index) &&
          anchors.length > 0
        const shift = isLed
          ? {
              x: anchors.reduce((sum, { x }) => sum + x, 0) / anchors.length,
              y: anchors.reduce((sum, { y }) => sum + y, 0) / anchors.length,
            }
          : shiftOf(index)
        return {
          ...node,
          x: Math.round(node.x + shift.x),
          y: Math.round(node.y + shift.y),
        }
      }),
    }
  })
}

// Of the curve, as handles may lie outside of it.
export const measurePiece = (piece: PathData[]): Rect =>
  readOutline(piece).bounds

const hasSameSize = (left: Rect, right: Rect) =>
  Math.abs(left.xMax - left.xMin - right.xMax + right.xMin) < 1 &&
  Math.abs(left.yMax - left.yMin - right.yMax + right.yMin) < 1

export const placePiece = (
  piece: PathData[],
  box: Rect
): { paths: PathData[]; issues: PartScalingIssue[] } => {
  const bounds = measurePiece(piece)
  return hasSameSize(bounds, box) && piece.every(({ closed }) => closed)
    ? {
        paths: shiftPaths(piece, {
          x: Math.round(box.xMin - bounds.xMin),
          y: Math.round(box.yMin - bounds.yMin),
        }),
        issues: [],
      }
    : fitPart(piece, box)
}

const checkMoved = (before: PathData[], after: PathData[]) => {
  const old = readOutline(before).edges
  const moved = readOutline(after).edges
  const crossed = findCrossings(old)
  const areas = areasOf(old)
  const issues: PartScalingIssue[] = []
  if ([...findCrossings(moved)].some((key) => !crossed.has(key))) {
    issues.push('crossing')
  }
  const newAreas = areasOf(moved)
  if (
    [...areas].some(
      ([path, area]) => area !== 0 && area * (newAreas.get(path) ?? 0) <= 0
    )
  ) {
    issues.push('flippedContour')
  }
  return issues
}

const cutPiece = (piece: PathData[], [from, to]: [CutPoint, CutPoint]) => {
  const parts = listPieces(piece).map((part) => cutOutline(part, from, to))
  return parts.some(Boolean)
    ? listPieces(piece).flatMap((part, index) => parts[index] ?? part)
    : null
}

// Every number refers to the pieces as they were before the first edit.
export const editPieces = (paths: PathData[], edits: PieceEdit[]) => {
  const pieces = listPieces(paths)
  const changed = new Map<number, PathData[]>()
  const issues = new Map<number, PartScalingIssue[]>()
  const missedCuts: number[] = []
  for (const { piece, isRemoved, cut, shift, box, points } of edits) {
    let current = isRemoved ? [] : (changed.get(piece) ?? pieces[piece]!)
    const found = issues.get(piece) ?? []
    if (current.length > 0) {
      if (cut) {
        const parts = cutPiece(current, cut)
        if (!parts) {
          missedCuts.push(piece)
        }
        current = parts ?? current
      }
      if (shift) {
        current = shiftPaths(current, shift)
      }
      if (box) {
        const placed = placePiece(current, box)
        current = placed.paths
        found.push(...placed.issues)
      }
      if (points) {
        const moved = movePoints(current, points)
        found.push(...checkMoved(current, moved))
        current = moved
      }
    }
    changed.set(piece, current)
    issues.set(piece, found)
  }
  return {
    paths: pieces.flatMap((piece, index) => changed.get(index) ?? piece),
    issues,
    missedCuts,
  }
}
