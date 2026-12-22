import { getNodeSegmentType, type PathData } from '@/domain'
import {
  getPathsBounds,
  groupPathsByPartBoxes,
  mapGlyphwikiBoxToFontUnits,
  scorePartFit,
  transformPaths,
  type FontVerticalBox,
  type Rect,
} from '@/lib/components/componentAssembly'
import type { PartSlot } from '@/lib/components/radicalForms'

export interface PartFrame {
  advanceWidth: number
  verticalBox: FontVerticalBox
}

// Share of the em a cut-out part may stray from its GlyphWiki box. On two
// commercial fonts this accepts about 70% of the characters.
const MAX_PART_DEVIATION = 0.12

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

// Null when the part cannot be told apart, e.g. its strokes are merged with a
// neighbour's.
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

const centerOf = (rect: Rect) => ({
  x: (rect.xMin + rect.xMax) / 2,
  y: (rect.yMin + rect.yMax) / 2,
})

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
  target: PartSlot
) => {
  const byForm = new Map<string, PartDonor[]>()
  for (const { glyphId, slots } of donors) {
    const best = new Map<string, PartDonor>()
    for (const slot of slots) {
      const score = scorePartFit(slot.box, target.box)
      if (
        score <= MAX_FIT_SCORE &&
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

// A cut that caught a neighbour's stroke, or missed one, has a different
// number of outlines from the rest.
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
