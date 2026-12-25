// Fits one part to its place in a character that is partly drawn: the size
// and weight that the font would give it, as far from the rest as usual.

import type { PathData } from '@/domain'
import {
  getPathsBounds,
  groupPathsByPartBoxes,
  mapGlyphwikiBoxToFontUnits,
  transformPaths,
  type FontVerticalBox,
  type Rect,
} from '@/lib/components/componentAssembly'
import {
  costOf,
  cutSource,
  limitWeightChange,
  measureUsualGap,
  medianOf,
  type Cut,
  type DrawnCharacter,
} from '@/lib/components/glyphAssembly'
import { predictPartBoxes } from '@/lib/components/partPlacement'
import { fitPart, type PartScalingIssue } from '@/lib/components/partScaling'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { measureGap, pullPartsApart } from '@/lib/components/partSpacing'
import type { PartSlot } from '@/lib/components/radicalForms'

// A character that has the part, and which of its outlines that is.
export interface PartOrigin {
  character: string
  slot: PartSlot
  drawn: DrawnCharacter
  outlines: number[]
}

export interface PartPlace {
  slot: PartSlot
  advanceWidth: number
  verticalBox: FontVerticalBox
  // What the character has already.
  beside: PathData[]
}

export interface FittedOutlines {
  paths: PathData[]
  // What the resizing did not do well.
  isRough: boolean
}

// Of the sources in the most similar places.
const STEM_SOURCES = 5
const MIN_STEM_SOURCES = 3
const GAP_SOURCES = 5
// Share of the usual distance between two parts that is still fine.
const CLOSE_SHARE = 0.6
// Shares of the em.
const MIN_GAP = 0.008
const MAX_OFF = 0.03
const MAX_SHIFTS = 30
const MAX_FITS = 3

const BROKEN = new Set<PartScalingIssue>([
  'empty',
  'invalidBox',
  'openPath',
  'tooManyNodes',
  'crossing',
  'flippedContour',
])
// A whole character has to be resized a lot to stand beside another, and all
// characters of a font can have many points.
const HARMLESS = new Set<PartScalingIssue>(['extremeRatio', 'manyNodes'])

const cutOrigin = (
  { character, slot, drawn, outlines }: PartOrigin,
  place: PartPlace
) =>
  cutSource(
    { character, slot, cost: costOf(slot.box, place.slot.box) },
    drawn,
    place.verticalBox,
    { outlines }
  )

// The place of a character that has no known parts is all of the em, which
// says nothing about its margins.
const hasKnownPlace = ({ slot: { siblings, box } }: Cut) =>
  siblings.length > 0 || box.x1 > 0 || box.x2 < 200

const SIDES = ['xMin', 'xMax', 'yMin', 'yMax'] as const

// The weight of this part in other characters. Whole characters and the parts
// beside it are drawn with other strokes and say less.
const findUsualStems = (cuts: Cut[]) => {
  const stems = cuts
    .slice(0, STEM_SOURCES)
    .flatMap(({ paths }) => measureStemWidths(paths) ?? [])
  return stems.length >= MIN_STEM_SOURCES
    ? {
        x: medianOf(stems.map(({ x }) => x)),
        y: medianOf(stems.map(({ y }) => y)),
      }
    : null
}

const stretch = (paths: PathData[], from: Rect, to: Rect) => {
  const scaleX = (to.xMax - to.xMin) / Math.max(1, from.xMax - from.xMin)
  const scaleY = (to.yMax - to.yMin) / Math.max(1, from.yMax - from.yMin)
  return transformPaths(paths, {
    scaleX,
    scaleY,
    offsetX: to.xMin - from.xMin * scaleX,
    offsetY: to.yMin - from.yMin * scaleY,
  })
}

// Null where the outlines should rather stay as they were drawn.
export const createPartFitter = (origins: PartOrigin[], place: PartPlace) => {
  const { slot, advanceWidth, verticalBox, beside } = place
  const emHeight = verticalBox.top - verticalBox.bottom
  const toRect = (box: PartSlot['box']) =>
    mapGlyphwikiBoxToFontUnits(box, advanceWidth, verticalBox)
  const cuts = origins
    .flatMap((origin) => cutOrigin(origin, place) ?? [])
    .sort((left, right) => left.cost - right.cost)
  const [usualBox] = predictPartBoxes(
    [
      {
        slot: toRect(slot.box),
        samples: cuts.filter(hasKnownPlace).map(({ sample }) => sample),
      },
    ],
    emHeight
  ) as [Rect]
  const usualStems = findUsualStems(cuts)
  const minGap = Math.max(
    MIN_GAP * emHeight,
    CLOSE_SHARE * measureUsualGap(cuts.slice(0, GAP_SOURCES))
  )
  const others = groupPathsByPartBoxes(
    beside,
    slot.siblings.map(toRect),
    true
  ).groups.flatMap((paths) => {
    const box = getPathsBounds(paths)
    return box ? [{ paths, box, isFixed: true }] : []
  })

  // Resizing takes much longer than a stretch that shows how far to go.
  const findClearBox = (paths: PathData[], box: Rect) => {
    let clear = box
    for (let shift = 0; shift < MAX_SHIFTS; shift += 1) {
      const next = pullPartsApart(
        [
          { paths: stretch(paths, box, clear), box: clear, isFixed: false },
          ...others,
        ],
        minGap
      ).get(0)
      if (!next) break
      clear = next
    }
    return clear
  }

  const fit = (paths: PathData[]) => {
    const own = measureStemWidths(paths)
    const fitTo = (box: Rect) =>
      fitPart(paths, box, {
        targetStems:
          own && usualStems
            ? {
                x: limitWeightChange(usualStems.x, own.x),
                y: limitWeightChange(usualStems.y, own.y),
              }
            : undefined,
      })
    let box = usualBox
    let fitted = fitTo(box)
    for (let round = 1; round < MAX_FITS; round += 1) {
      const clear = findClearBox(fitted.paths, box)
      if (clear === box) break
      box = clear
      fitted = fitTo(box)
    }
    return { ...fitted, box }
  }

  const fitsAsDrawn = (moved: PathData[], box: Rect) => {
    const bounds = getPathsBounds(moved)!
    return (
      SIDES.every(
        (side) => Math.abs(bounds[side] - box[side]) <= MAX_OFF * emHeight
      ) && others.every(({ paths }) => measureGap(moved, paths) >= minGap)
    )
  }

  // `moved` are the outlines in place, but as large as they were drawn.
  return (origin: PartOrigin, moved: PathData[]): FittedOutlines | null => {
    const cut = cutOrigin(origin, place)
    if (!cut) return null
    const { paths, issues, box } = fit(cut.paths)
    if (issues.some((issue) => BROKEN.has(issue))) return null
    const isRough = issues.some((issue) => !HARMLESS.has(issue))
    return isRough && fitsAsDrawn(moved, box) ? null : { paths, isRough }
  }
}
