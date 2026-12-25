import { getNodeSegmentType, type PathData } from '@/domain'
import {
  getPathsBounds,
  groupPathsByPartBoxes,
  isNested,
  mapGlyphwikiBoxToFontUnits,
  scorePartFit,
  transformPaths,
  type FontVerticalBox,
  type Rect,
} from '@/lib/components/componentAssembly'
import type { PartSlot } from '@/lib/components/radicalForms'
import {
  unionBoxes,
  type GlyphwikiPartBox,
} from '@/lib/glyph/glyphwikiComposition'
import { getStroke } from '@/lib/strokes/stroke'

export interface PartFrame {
  advanceWidth: number
  verticalBox: FontVerticalBox
}

// Share of the em an outline may stray from its GlyphWiki box.
const MAX_PART_DEVIATION = 0.12
// Ink that is smaller by more than this lacks a part.
const MAX_MISSING_INK = 0.15

const partRectOf = (slot: PartSlot, frame: PartFrame) =>
  mapGlyphwikiBoxToFontUnits(slot.box, frame.advanceWidth, frame.verticalBox)

export const splitOutPart = (
  paths: PathData[],
  slot: PartSlot,
  frame: PartFrame
) => {
  const { groups, remaining } = groupPathsByPartBoxes(
    paths,
    [slot.box, ...slot.siblings].map((box) =>
      mapGlyphwikiBoxToFontUnits(box, frame.advanceWidth, frame.verticalBox)
    )
  )
  const [part = [], ...others] = groups
  return { part, others, remaining }
}

const deviationOf = (bounds: Rect, rect: Rect) =>
  Math.max(
    Math.abs(bounds.xMin - rect.xMin),
    Math.abs(bounds.xMax - rect.xMax),
    Math.abs(bounds.yMin - rect.yMin),
    Math.abs(bounds.yMax - rect.yMax)
  )

// Null when the part cannot be told apart, e.g. it is merged with a neighbour.
export const cutPartFromDonor = (
  paths: PathData[],
  slot: PartSlot,
  frame: PartFrame
): PathData[] | null => {
  const { part, others, remaining } = splitOutPart(paths, slot, frame)
  const bounds = getPathsBounds(part)
  const emHeight = frame.verticalBox.top - frame.verticalBox.bottom
  return bounds &&
    remaining.length === 0 &&
    others.every((group) => group.length > 0) &&
    deviationOf(bounds, partRectOf(slot, frame)) <=
      emHeight * MAX_PART_DEVIATION
    ? part
    : null
}

const stretchTo = (rect: Rect, from: Rect, to: Rect): Rect => {
  const x = (value: number) =>
    to.xMin +
    ((value - from.xMin) / Math.max(1, from.xMax - from.xMin)) *
      (to.xMax - to.xMin)
  const y = (value: number) =>
    to.yMin +
    ((value - from.yMin) / Math.max(1, from.yMax - from.yMin)) *
      (to.yMax - to.yMin)
  return {
    xMin: x(rect.xMin),
    xMax: x(rect.xMax),
    yMin: y(rect.yMin),
    yMax: y(rect.yMax),
  }
}

// Fonts fill the em box differently, so the boxes are fitted to the ink first.
export const cutPartFromCharacter = (
  paths: PathData[],
  slot: PartSlot,
  frame: PartFrame
): PathData[] | null => {
  const ink = getPathsBounds(paths)
  if (!ink) {
    return null
  }
  const boxes = [slot.box, ...slot.siblings]
  const toRect = (box: GlyphwikiPartBox) =>
    mapGlyphwikiBoxToFontUnits(box, frame.advanceWidth, frame.verticalBox)
  const whole = toRect(unionBoxes(boxes))
  const emHeight = frame.verticalBox.top - frame.verticalBox.bottom
  const missingInk = Math.max(
    whole.xMax - whole.xMin - (ink.xMax - ink.xMin),
    whole.yMax - whole.yMin - (ink.yMax - ink.yMin)
  )
  if (missingInk > emHeight * MAX_MISSING_INK) {
    return cutPartFromDonor(paths, slot, frame)
  }
  const rects = boxes.map((box) => stretchTo(toRect(box), whole, ink))
  const [part = [], ...others] = groupPathsByPartBoxes(
    paths,
    rects,
    true
  ).groups
  const bounds = getPathsBounds(part)
  return bounds &&
    others.every((group) => group.length > 0) &&
    deviationOf(bounds, rects[0]!) <= emHeight * MAX_PART_DEVIATION
    ? part
    : cutPartFromDonor(paths, slot, frame)
}

const MAX_COVERED_SHARE = 0.4

const coveredShare = (rect: Rect, by: Rect) =>
  (Math.max(0, Math.min(rect.xMax, by.xMax) - Math.max(rect.xMin, by.xMin)) *
    Math.max(0, Math.min(rect.yMax, by.yMax) - Math.max(rect.yMin, by.yMin))) /
  Math.max(1, (rect.xMax - rect.xMin) * (rect.yMax - rect.yMin))

// Null when taking the part out would break others; empty when it is not drawn.
export const findReplaceablePart = (
  paths: PathData[],
  slot: PartSlot,
  frame: PartFrame
): PathData[] | null => {
  const { part, others, remaining } = splitOutPart(paths, slot, frame)
  if (remaining.length > 0) {
    return null
  }
  const areas = [slot.box, ...slot.siblings].map((box, index) => ({
    rect: mapGlyphwikiBoxToFontUnits(
      box,
      frame.advanceWidth,
      frame.verticalBox
    ),
    bounds: getPathsBounds([part, ...others][index] ?? []),
  }))
  // An enclosure covers its content by design, unless that content is missing.
  const isMerged = areas.some(
    (area) =>
      area.bounds &&
      areas.some(
        (other) =>
          other !== area &&
          (!other.bounds ||
            (!isNested(other.rect, area.rect) &&
              coveredShare(other.rect, area.rect) <= MAX_COVERED_SHARE)) &&
          coveredShare(other.rect, area.bounds!) > MAX_COVERED_SHARE
      )
  )
  return isMerged ? null : part
}

const sizeDifferenceOf = (left: Rect, right: Rect) =>
  Math.max(
    Math.abs(left.xMax - left.xMin - (right.xMax - right.xMin)),
    Math.abs(left.yMax - left.yMin - (right.yMax - right.yMin))
  )

const centerOf = (rect: Rect) => ({
  x: (rect.xMin + rect.xMax) / 2,
  y: (rect.yMin + rect.yMax) / 2,
})

const sizeOf = ({ xMin, xMax, yMin, yMax }: Rect) => [xMax - xMin, yMax - yMin]

// A thin side may differ a lot, as strokes have other weights.
const isUnlike = (size: number[], partSize: number[]) =>
  partSize.some((length, axis) => {
    const difference = Math.abs(length - size[axis]!)
    return difference > length * 0.4 && difference > Math.max(...partSize) * 0.1
  })

// Strokes drawn one by one can lie in the place of a part that is not drawn yet.
const areStrokesOfAnother = (found: PathData[], part: PathData[]) => {
  if (found.length === 0 || !found.every((path) => getStroke(path))) {
    return false
  }
  const [bounds, partBounds] = [getPathsBounds(found), getPathsBounds(part)]
  return (
    found.length < part.length ||
    (found.length === 1 &&
      bounds !== null &&
      partBounds !== null &&
      isUnlike(sizeOf(bounds), sizeOf(partBounds)))
  )
}

// What goes when another drawing of the part comes in.
export const listReplacedPaths = (found: PathData[], part: PathData[]) =>
  areStrokesOfAnother(found, part) ? [] : found

// Translation only, as scaling would change the stroke weight.
export const placePart = (
  paths: PathData[],
  donor: { slot: PartSlot; frame: PartFrame },
  target: { slot: PartSlot; frame: PartFrame }
) => {
  const from = centerOf(partRectOf(donor.slot, donor.frame))
  const to = centerOf(partRectOf(target.slot, target.frame))
  return transformPaths(paths, {
    scaleX: 1,
    scaleY: 1,
    offsetX: Math.round(to.x - from.x),
    offsetY: Math.round(to.y - from.y),
  })
}

// Keeps the position a designer gave the part that is there now.
const placeOver = (paths: PathData[], existing: PathData[]) => {
  const from = centerOf(getPathsBounds(paths)!)
  const to = centerOf(getPathsBounds(existing)!)
  return transformPaths(paths, {
    scaleX: 1,
    scaleY: 1,
    offsetX: Math.round(to.x - from.x),
    offsetY: Math.round(to.y - from.y),
  })
}

const outlineKeyOf = (paths: PathData[]) =>
  paths
    .map((path) =>
      path.nodes.map((node) => `${node.kind},${node.x},${node.y}`).join(' ')
    )
    .sort()
    .join('|')

export interface PartCopyPlan {
  kept: PathData[]
  removed: PathData[]
  added: PathData[]
  // Whether the result can be trusted without a look at it.
  isClear: boolean
  isUnchanged: boolean
}

// Above this the slot differs too much for an unscaled part.
const GOOD_FIT_SCORE = 0.2
const MAX_SIZE_DIFFERENCE = 0.12

// All that an unfinished glyph holds may be this part, away from its slot.
const holdsOnlyThePart = (paths: PathData[], part: PathData[], limit: number) =>
  paths.length === part.length &&
  sizeDifferenceOf(getPathsBounds(paths)!, getPathsBounds(part)!) <= limit

const isClearCopy = (
  part: { slot: PartSlot },
  target: { paths: PathData[]; slot: PartSlot; frame: PartFrame },
  found: PathData[],
  removed: PathData[],
  added: PathData[]
) => {
  // It may be the same part in fewer strokes, below the new one.
  if (found.length > 0 && removed.length === 0) return false
  const emHeight =
    target.frame.verticalBox.top - target.frame.verticalBox.bottom
  const maxDifference = emHeight * MAX_SIZE_DIFFERENCE
  if (removed.length === 0) {
    const { others } = splitOutPart(target.paths, target.slot, target.frame)
    return (
      target.paths.length > 0 &&
      others.every((group) => group.length > 0) &&
      !holdsOnlyThePart(target.paths, added, maxDifference) &&
      scorePartFit(part.slot.box, target.slot.box) <= GOOD_FIT_SCORE
    )
  }
  return (
    cutPartFromDonor(target.paths, target.slot, target.frame) !== null &&
    sizeDifferenceOf(getPathsBounds(added)!, getPathsBounds(removed)!) <=
      maxDifference
  )
}

// Null when the part cannot be placed safely.
export const planPartCopy = (
  part: { paths: PathData[]; slot: PartSlot; frame: PartFrame },
  target: { paths: PathData[]; slot: PartSlot; frame: PartFrame }
): PartCopyPlan | null => {
  const found = findReplaceablePart(target.paths, target.slot, target.frame)
  if (!found || part.paths.length === 0) {
    return null
  }
  const removed = listReplacedPaths(found, part.paths)
  const kept = target.paths.filter((path) => !removed.includes(path))
  const added =
    removed.length > 0
      ? placeOver(part.paths, removed)
      : placePart(part.paths, part, target)
  return canShareLayer(kept, added)
    ? {
        kept,
        removed,
        added,
        isClear: isClearCopy(part, target, found, removed, added),
        isUnchanged: outlineKeyOf(added) === outlineKeyOf(removed),
      }
    : null
}

const curveKindsOf = (paths: PathData[]) =>
  new Set(
    paths
      .flatMap((path) => path.nodes.map(getNodeSegmentType))
      .filter((kind) => kind === 'cubic' || kind === 'quadratic')
  )

// A layer mixing cubic and quadratic curves cannot be saved.
export const canShareLayer = (left: PathData[], right: PathData[]) =>
  curveKindsOf([...left, ...right]).size <= 1

export interface PartDonor {
  glyphId: string
  slot: PartSlot
  score: number
}

// Parts are never scaled, so one drawn for a very different slot cannot fit.
const MAX_FIT_SCORE = 0.6

export const rankPartDonors = (
  donors: Array<{ glyphId: string; slots: PartSlot[] }>,
  target: PartSlot,
  maxScore = MAX_FIT_SCORE
) => {
  const byForm = new Map<string, PartDonor[]>()
  for (const { glyphId, slots } of donors) {
    const best = new Map<string, PartDonor>()
    for (const slot of slots) {
      const score = scorePartFit(slot.box, target.box)
      if (
        score <= maxScore &&
        score < (best.get(slot.form)?.score ?? Number.POSITIVE_INFINITY)
      ) {
        best.set(slot.form, { glyphId, slot, score })
      }
    }
    for (const [form, donor] of best) {
      const list = byForm.get(form)
      if (list) {
        list.push(donor)
      } else {
        byForm.set(form, [donor])
      }
    }
  }
  for (const list of byForm.values()) {
    list.sort((left, right) => left.score - right.score)
  }
  return byForm
}

const STANDALONE_VOTES = 2

// A cut that caught or missed a stroke has a different number of outlines.
export const keepConsistentCuts = <T extends { paths: PathData[] }>(
  cuts: T[],
  standaloneOutlineCount: number | null
) => {
  const votes = new Map<number, number>()
  if (standaloneOutlineCount) {
    votes.set(standaloneOutlineCount, STANDALONE_VOTES)
  }
  for (const { paths } of cuts) {
    votes.set(paths.length, (votes.get(paths.length) ?? 0) + 1)
  }
  const [expected] =
    [...votes].sort((left, right) => right[1] - left[1])[0] ?? []
  return cuts.filter(({ paths }) => paths.length === expected)
}
