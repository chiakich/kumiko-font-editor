// Geometry helpers for assembling CJK glyphs from parts of other glyphs,
// guided by GlyphWiki part placement boxes.

import type { FontData, PathData } from '@/domain'
import type { GlyphwikiPartBox } from '@/lib/glyph/glyphwikiComposition'

export interface Rect {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

export interface FontVerticalBox {
  // Font-unit y of the em-box top/bottom (CJK design space).
  top: number
  bottom: number
}

export const getFontVerticalBox = (
  fontData: Pick<FontData, 'unitsPerEm' | 'lineMetricsHorizontalLayout'>
): FontVerticalBox => {
  const unitsPerEm = fontData.unitsPerEm ?? 1000
  const metrics = fontData.lineMetricsHorizontalLayout
  const ascender = metrics?.ascender?.value ?? Math.round(unitsPerEm * 0.88)
  const descender = metrics?.descender?.value ?? ascender - unitsPerEm
  // Many fonts add line spacing evenly above and below the em box.
  const spacing = Math.max(0, ascender - descender - unitsPerEm)
  const top = Math.round(ascender - spacing / 2)
  return { top, bottom: top - unitsPerEm }
}

// GlyphWiki boxes live on a 200x200 canvas with y growing downward; the
// canvas spans the full em box horizontally (advance width) and vertically.
export const mapGlyphwikiBoxToFontUnits = (
  box: GlyphwikiPartBox,
  advanceWidth: number,
  verticalBox: FontVerticalBox
): Rect => {
  const emHeight = verticalBox.top - verticalBox.bottom
  return {
    xMin: (box.x1 / 200) * advanceWidth,
    xMax: (box.x2 / 200) * advanceWidth,
    yMax: verticalBox.top - (box.y1 / 200) * emHeight,
    yMin: verticalBox.top - (box.y2 / 200) * emHeight,
  }
}

export const mapFontUnitsToGlyphwikiBox = (
  rect: Rect,
  advanceWidth: number,
  verticalBox: FontVerticalBox
): GlyphwikiPartBox => {
  const emHeight = verticalBox.top - verticalBox.bottom
  return {
    x1: (rect.xMin / advanceWidth) * 200,
    x2: (rect.xMax / advanceWidth) * 200,
    y1: ((verticalBox.top - rect.yMax) / emHeight) * 200,
    y2: ((verticalBox.top - rect.yMin) / emHeight) * 200,
  }
}

export const getPathsBounds = (paths: PathData[]): Rect | null => {
  let bounds: Rect | null = null
  for (const path of paths) {
    for (const node of path.nodes) {
      if (!bounds) {
        bounds = { xMin: node.x, yMin: node.y, xMax: node.x, yMax: node.y }
        continue
      }
      bounds.xMin = Math.min(bounds.xMin, node.x)
      bounds.yMin = Math.min(bounds.yMin, node.y)
      bounds.xMax = Math.max(bounds.xMax, node.x)
      bounds.yMax = Math.max(bounds.yMax, node.y)
    }
  }
  return bounds
}

const rectArea = (rect: Rect) =>
  Math.max(0, rect.xMax - rect.xMin) * Math.max(0, rect.yMax - rect.yMin)

const intersectionArea = (left: Rect, right: Rect) => {
  const xOverlap = Math.max(
    0,
    Math.min(left.xMax, right.xMax) - Math.max(left.xMin, right.xMin)
  )
  const yOverlap = Math.max(
    0,
    Math.min(left.yMax, right.yMax) - Math.max(left.yMin, right.yMin)
  )
  return xOverlap * yOverlap
}

const PART_OVERLAP_THRESHOLD = 0.55

// Pick the paths of a donor glyph that belong to the part occupying
// `partBox` (both in the donor's font units).
export const extractPartPaths = (paths: PathData[], partBox: Rect) =>
  paths.filter((path) => {
    const bounds = getPathsBounds([path])
    if (!bounds) {
      return false
    }
    const area = rectArea(bounds)
    if (area === 0) {
      // Degenerate (e.g. vertical stroke): fall back to center containment.
      const centerX = (bounds.xMin + bounds.xMax) / 2
      const centerY = (bounds.yMin + bounds.yMax) / 2
      return (
        centerX >= partBox.xMin &&
        centerX <= partBox.xMax &&
        centerY >= partBox.yMin &&
        centerY <= partBox.yMax
      )
    }
    return intersectionArea(bounds, partBox) / area >= PART_OVERLAP_THRESHOLD
  })

const GROUP_OVERLAP_THRESHOLD = 0.4
const NESTED_SHARE = 0.8

const signedAreaOf = (path: PathData) =>
  path.nodes.reduce((sum, node, index) => {
    const next = path.nodes[(index + 1) % path.nodes.length]!
    return sum + node.x * next.y - next.x * node.y
  }, 0) / 2

const containsPoint = (path: PathData, point: { x: number; y: number }) => {
  let isInside = false
  for (let index = 0; index < path.nodes.length; index += 1) {
    const from = path.nodes[index]!
    const to = path.nodes[(index + 1) % path.nodes.length]!
    if (
      from.y > point.y !== to.y > point.y &&
      point.x <
        ((to.x - from.x) * (point.y - from.y)) / (to.y - from.y) + from.x
    ) {
      isInside = !isInside
    }
  }
  return isInside
}

const containsRect = (outer: Rect, inner: Rect) =>
  outer.xMin <= inner.xMin &&
  outer.xMax >= inner.xMax &&
  outer.yMin <= inner.yMin &&
  outer.yMax >= inner.yMax

// Maps each hole to the outline it is cut from.
export const findHoleOwners = (paths: PathData[]) => {
  const shapes = paths.flatMap((path) => {
    const bounds = getPathsBounds([path])
    return bounds ? [{ path, bounds, area: signedAreaOf(path) }] : []
  })
  const owners = new Map<PathData, PathData>()
  for (const shape of shapes) {
    const containers = shapes
      .filter(
        (other) =>
          Math.abs(other.area) > Math.abs(shape.area) &&
          containsRect(other.bounds, shape.bounds) &&
          containsPoint(other.path, shape.path.nodes[0]!)
      )
      .sort((left, right) => Math.abs(left.area) - Math.abs(right.area))
    const filledSign = Math.sign(containers.at(-1)?.area ?? shape.area)
    if (Math.sign(shape.area) !== filledSign) {
      const owner = containers.find(
        ({ area }) => Math.sign(area) === filledSign
      )
      if (owner) {
        owners.set(shape.path, owner.path)
      }
    }
  }
  return owners
}

const shapeMatch = (left: Rect, right: Rect) => {
  const shared = intersectionArea(left, right)
  return shared / Math.max(1, rectArea(left) + rectArea(right) - shared)
}

export const isNested = (left: Rect, right: Rect) =>
  intersectionArea(left, right) >=
  NESTED_SHARE * Math.min(rectArea(left), rectArea(right))

const findPartIndex = (path: PathData, partRects: Rect[]) => {
  const bounds = getPathsBounds([path])
  if (!bounds) {
    return -1
  }

  const area = rectArea(bounds)
  const candidates = partRects
    .map((rect, index) => ({
      rect,
      index,
      ratio:
        area > 0
          ? intersectionArea(bounds, rect) / area
          : containsRect(rect, {
                xMin: (bounds.xMin + bounds.xMax) / 2,
                xMax: (bounds.xMin + bounds.xMax) / 2,
                yMin: (bounds.yMin + bounds.yMax) / 2,
                yMax: (bounds.yMin + bounds.yMax) / 2,
              })
            ? 1
            : 0,
    }))
    .filter(({ ratio }) => ratio >= GROUP_OVERLAP_THRESHOLD)
  if (candidates.length === 0) {
    return -1
  }
  return candidates.reduce((best, candidate) => {
    // An enclosure's box covers its content too, so there the shape decides.
    const isBetter = isNested(best.rect, candidate.rect)
      ? shapeMatch(bounds, candidate.rect) > shapeMatch(bounds, best.rect)
      : candidate.ratio > best.ratio
    return isBetter ? candidate : best
  }).index
}

const distanceTo = (bounds: Rect, rect: Rect) =>
  Math.hypot(
    Math.max(0, rect.xMin - bounds.xMax, bounds.xMin - rect.xMax),
    Math.max(0, rect.yMin - bounds.yMax, bounds.yMin - rect.yMax)
  )

// The part that an outline outside of all boxes belongs to.
const findNearestPart = (path: PathData, partRects: Rect[]) => {
  const bounds = getPathsBounds([path])
  if (!bounds) {
    return -1
  }
  const shared = partRects.map((rect) => intersectionArea(bounds, rect))
  const most = Math.max(...shared)
  if (most > 0) {
    return shared.indexOf(most)
  }
  const distances = partRects.map((rect) => distanceTo(bounds, rect))
  return distances.indexOf(Math.min(...distances))
}

// Partition paths among semantic part boxes (e.g. the 火/垔 regions of 煙):
// each path goes to the box covering most of it, holes with their outline;
// unclaimed paths are returned separately for geometric fallback grouping.
export const groupPathsByPartBoxes = (
  paths: PathData[],
  partRects: Rect[],
  claimsStrays = false
): { groups: PathData[][]; remaining: PathData[] } => {
  const groups: PathData[][] = partRects.map(() => [])
  const remaining: PathData[] = []
  const holeOwners = findHoleOwners(paths)

  for (const path of paths) {
    const shape = holeOwners.get(path) ?? path
    const found = findPartIndex(shape, partRects)
    const index =
      found < 0 && claimsStrays ? findNearestPart(shape, partRects) : found
    ;(groups[index] ?? remaining).push(path)
  }

  return { groups, remaining }
}

export interface AlignTransform {
  scaleX: number
  scaleY: number
  offsetX: number
  offsetY: number
}

// Translation only: the part keeps its drawn size and stroke weights, while
// preserving where it sits inside its original GlyphWiki part box.
export const computePartBoxPlacement = (
  sourcePartBox: Rect,
  targetPartBox: Rect
): AlignTransform => ({
  scaleX: 1,
  scaleY: 1,
  offsetX: Math.round(targetPartBox.xMin - sourcePartBox.xMin),
  offsetY: Math.round(targetPartBox.yMax - sourcePartBox.yMax),
})

let transformIdCounter = 0
const nextId = (prefix: string) =>
  `${prefix}_ca${(transformIdCounter += 1).toString(36)}_${Math.random().toString(36).slice(2, 8)}`

export const transformPaths = (
  paths: PathData[],
  transform: AlignTransform
): PathData[] =>
  paths.map((path) => ({
    id: nextId('path'),
    closed: path.closed,
    nodes: path.nodes.map((node) => ({
      ...node,
      id: nextId('node'),
      x: Math.round(node.x * transform.scaleX + transform.offsetX),
      y: Math.round(node.y * transform.scaleY + transform.offsetY),
    })),
  }))

// Lower is better: compares the part's normalized geometry (relative to the
// em box) between a donor glyph and the target placement.
export const scorePartFit = (
  donorBox: GlyphwikiPartBox,
  targetBox: GlyphwikiPartBox
) => {
  const donorWidth = (donorBox.x2 - donorBox.x1) / 200
  const donorHeight = (donorBox.y2 - donorBox.y1) / 200
  const targetWidth = (targetBox.x2 - targetBox.x1) / 200
  const targetHeight = (targetBox.y2 - targetBox.y1) / 200
  const donorCenterX = (donorBox.x1 + donorBox.x2) / 400
  const donorCenterY = (donorBox.y1 + donorBox.y2) / 400
  const targetCenterX = (targetBox.x1 + targetBox.x2) / 400
  const targetCenterY = (targetBox.y1 + targetBox.y2) / 400

  return (
    Math.abs(donorWidth - targetWidth) +
    Math.abs(donorHeight - targetHeight) +
    0.5 *
      (Math.abs(donorCenterX - targetCenterX) +
        Math.abs(donorCenterY - targetCenterY))
  )
}
