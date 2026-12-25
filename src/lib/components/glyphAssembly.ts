// Builds a character from parts of characters that the font already has.

import type { PathData } from '@/domain'
import {
  getPathsBounds,
  mapGlyphwikiBoxToFontUnits,
  type FontVerticalBox,
  type Rect,
} from '@/lib/components/componentAssembly'
import {
  canShareLayer,
  cutPartFromCharacter,
} from '@/lib/components/partReplacement'
import {
  predictPartBoxes,
  unionRects,
  type PlacementSample,
} from '@/lib/components/partPlacement'
import { listPieces } from '@/lib/components/outlinePieces'
import { fitPart, type PartScalingIssue } from '@/lib/components/partScaling'
import {
  measureStemWidths,
  type StemWidths,
} from '@/lib/components/partScaling/stems'
import { measureGap, pullPartsApart } from '@/lib/components/partSpacing'
import { findPartSlots, type PartSlot } from '@/lib/components/radicalForms'
import {
  composeNestedPartBox,
  unionBoxes,
  type GlyphwikiPartBox,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'

export interface DrawnCharacter {
  paths: PathData[]
  advanceWidth: number
}

export interface LayoutPart {
  part: string
  slot: GlyphwikiPartBox
  // The character to take it from, instead of the best match.
  from?: string
  // Where its outline ends up, instead of where the font would put it.
  box?: Rect
  // Outlines of `from` that make up the part, instead of cutting by the boxes.
  pieces?: number[]
  // The same by their place among all outlines, as another master names them.
  outlines?: number[]
  // How much heavier the strokes get than those of the font.
  weight?: number
  // The larger parts that this one is a piece of, the outermost first.
  within?: Array<Pick<LayoutPart, 'part' | 'slot'>>
}

export interface AssembledPart {
  layout: LayoutPart
  from: string
  otherSources: string[]
  box: Rect
  scale: { x: number; y: number }
  issues: PartScalingIssue[]
  paths: PathData[]
  // Which outlines of `from` these are.
  outlines: number[]
  // How sure it is that they are all of the part and nothing else, up to 1.
  certainty: number
}

export interface Assembly {
  parts: AssembledPart[]
  missing: LayoutPart[]
  // The missing ones that cubic and quadratic curves keep apart.
  otherCurves: LayoutPart[]
  // Share of the smaller of two parts that lies on the other.
  overlap: number
}

export interface AssemblyInput {
  character: string
  layout: LayoutPart[]
  compositionMap: ReadonlyMap<string, GlyphwikiPartPlacement[]>
  drawnCharacters: Iterable<string>
  loadCharacters: (
    characters: string[]
  ) => Promise<ReadonlyMap<string, DrawnCharacter>>
  toForm: (character: string) => string
  advanceWidth: number
  verticalBox: FontVerticalBox
}

const MAX_TRIED_SOURCES = 16
const STEM_SOURCES = 3
const OTHER_SOURCES = 5
const TRIED_FITS = 4
const WHOLE_BOX: GlyphwikiPartBox = { x1: 0, y1: 0, x2: 200, y2: 200 }
const MAX_SPACING_ROUNDS = 3
// Share of the usual distance between two parts that is still fine.
const CLOSE_SHARE = 0.6
// Of a character that is not known to have the part.
const UNRELATED_COST = 10

export interface Source {
  character: string
  slot: PartSlot
  cost: number
}

export interface Cut {
  character: string
  slot: PartSlot
  cost: number
  host: PathData[]
  paths: PathData[]
  sample: PlacementSample
  isPicked: boolean
}

const sizeOf = ({ x1, y1, x2, y2 }: GlyphwikiPartBox) => ({
  width: Math.max(1, x2 - x1),
  height: Math.max(1, y2 - y1),
})

// Low when the part has nearly the size and the place that it needs.
export const costOf = (from: GlyphwikiPartBox, to: GlyphwikiPartBox) => {
  const source = sizeOf(from)
  const target = sizeOf(to)
  const shift =
    Math.abs(from.x1 + from.x2 - to.x1 - to.x2) +
    Math.abs(from.y1 + from.y2 - to.y1 - to.y2)
  return (
    Math.abs(Math.log(source.width / target.width)) +
    Math.abs(Math.log(source.height / target.height)) +
    shift / 800
  )
}

export const listSources = (
  input: Pick<AssemblyInput, 'toForm' | 'compositionMap'>,
  drawn: string[],
  forms: ReadonlySet<string>
) => {
  const sources = new Map<
    string,
    Array<{ character: string; slot: PartSlot }>
  >()
  const add = (character: string, slot: PartSlot) => {
    const list = sources.get(slot.form)
    if (list) {
      list.push({ character, slot })
    } else {
      sources.set(slot.form, [{ character, slot }])
    }
  }
  const pick = (part: string) => {
    const form = input.toForm(part)
    return forms.has(form) ? form : null
  }
  for (const character of drawn) {
    const form = pick(character)
    if (form) {
      const parts = input.compositionMap.get(character)
      add(character, {
        form,
        box: parts ? unionBoxes(parts.map(({ box }) => box)) : WHOLE_BOX,
        siblings: [],
      })
    }
    for (const slot of findPartSlots(input.compositionMap, character, pick)) {
      add(character, slot)
    }
  }
  return sources
}

const pickPieces = (paths: PathData[], numbers: number[]) => {
  const pieces = listPieces(paths)
  return numbers.length > 0 && numbers.every((number) => pieces[number])
    ? [...new Set(numbers)].flatMap((number) => pieces[number]!)
    : null
}

const pickOutlines = (paths: PathData[], outlines: number[]) =>
  outlines.every((outline) => paths[outline])
    ? outlines.map((outline) => paths[outline]!)
    : null

export const cutSource = (
  { character, slot, cost }: Source,
  drawn: DrawnCharacter | undefined,
  verticalBox: FontVerticalBox,
  { pieces, outlines }: Pick<LayoutPart, 'pieces' | 'outlines'> = {}
): Cut | null => {
  if (!drawn) {
    return null
  }
  const frame = { advanceWidth: drawn.advanceWidth, verticalBox }
  const toRect = (box: GlyphwikiPartBox) =>
    mapGlyphwikiBoxToFontUnits(box, drawn.advanceWidth, verticalBox)
  const isWhole = slot.siblings.length === 0
  const paths = pieces
    ? pickPieces(drawn.paths, pieces)
    : outlines
      ? pickOutlines(drawn.paths, outlines)
      : isWhole
        ? drawn.paths
        : cutPartFromCharacter(drawn.paths, slot, frame)
  const bounds = paths && getPathsBounds(paths)
  const rest =
    paths &&
    !isWhole &&
    getPathsBounds(drawn.paths.filter((path) => !paths.includes(path)))
  return bounds
    ? {
        character,
        slot,
        cost,
        host: drawn.paths,
        paths,
        isPicked: pieces !== undefined,
        sample: {
          slot: toRect(slot.box),
          bounds,
          rest: rest
            ? {
                slot: unionRects(slot.siblings.map(toRect)),
                bounds: rest,
              }
            : null,
          cost,
        },
      }
    : null
}

export const medianOf = (values: number[]) =>
  values.sort((left, right) => left - right)[values.length >> 1]!

// A part such as 忄 has no horizontal strokes to measure, whole characters do.
const findTargetStems = (cuts: Cut[]): StemWidths | undefined => {
  const stems = [...new Set(cuts.map(({ host }) => host))].flatMap(
    (host) => measureStemWidths(host) ?? []
  )
  return stems.length > 0
    ? {
        x: medianOf(stems.map(({ x }) => x)),
        y: medianOf(stems.map(({ y }) => y)),
      }
    : undefined
}

const MAX_WEIGHT_CHANGE = 1.25
export const limitWeightChange = (target: number, source: number) =>
  target / source > MAX_WEIGHT_CHANGE || source / target > MAX_WEIGHT_CHANGE
    ? source
    : target

// How much a source says about a part in a certain place.
const VOTE_SPREAD = 0.35
const DISTANT_VOTE = 0.05
const ALONE_VOTE = 1

// The number of outlines that most sources have, the more alike the place the
// more they count. A cut that caught or missed a stroke has another one.
const voteOnOutlines = (cuts: Cut[], alone: DrawnCharacter | undefined) => {
  const votes = new Map<number, number>()
  const voters = new Map<number, number>()
  let total = 0
  const vote = (count: number, weight: number) => {
    votes.set(count, (votes.get(count) ?? 0) + weight)
    voters.set(count, (voters.get(count) ?? 0) + 1)
    total += weight
  }
  if (alone) {
    vote(alone.paths.length, ALONE_VOTE)
  }
  for (const { paths, cost } of cuts) {
    vote(paths.length, Math.exp(-((cost / VOTE_SPREAD) ** 2)) + DISTANT_VOTE)
  }
  const expected = cuts.reduce<number | null>((best, { paths }) => {
    const count = votes.get(paths.length)!
    return best === null || count > votes.get(best)! ? paths.length : best
  }, null)
  return {
    likely: cuts.filter(({ paths }) => paths.length === expected),
    // Nothing says that the only cut of its kind is a good one.
    shareOf: ({ paths }: Cut) =>
      voters.get(paths.length)! > 1 ? votes.get(paths.length)! / total : 0,
  }
}

const SHAPE_WEIGHT = 2
const GRID = 8
const SAMPLES = 3
const OVERLAP_GRID = 100

// Which points of a grid over the box are inked, row by row.
const sampleInk = (paths: PathData[], box: Rect, count: number) => {
  const samples = new Uint8Array(count * count)
  for (let row = 0; row < count; row += 1) {
    const y = box.yMin + ((row + 0.5) / count) * (box.yMax - box.yMin)
    const crossings = paths
      .flatMap(({ nodes }) =>
        nodes.flatMap((from, index) => {
          const to = nodes[(index + 1) % nodes.length]!
          return from.y > y !== to.y > y
            ? {
                x: from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x),
                turn: to.y > from.y ? 1 : -1,
              }
            : []
        })
      )
      .sort((left, right) => left.x - right.x)
    let next = 0
    let winding = 0
    for (let column = 0; column < count; column += 1) {
      const x = box.xMin + ((column + 0.5) / count) * (box.xMax - box.xMin)
      while (next < crossings.length && crossings[next]!.x <= x) {
        winding += crossings[next]!.turn
        next += 1
      }
      samples[row * count + column] = winding === 0 ? 0 : 1
    }
  }
  return samples
}

// How much ink each cell of a grid over the part holds.
export const describeShape = (paths: PathData[], bounds: Rect) => {
  const cells = new Array<number>(GRID * GRID).fill(0)
  const count = GRID * SAMPLES
  sampleInk(paths, bounds, count).forEach((ink, index) => {
    const row = Math.floor(index / count / SAMPLES)
    const column = Math.floor((index % count) / SAMPLES)
    cells[row * GRID + column]! += ink
  })
  return cells
}

const MIN_PIECE_INK = 0.04

// A piece of the part can be joined to something else in the source, which
// leaves its place empty.
const holdsAllPieces = (
  { paths, sample }: Cut,
  pieces: GlyphwikiPartPlacement[] = []
) => {
  const { bounds } = sample
  const whole =
    pieces.length > 0 ? unionBoxes(pieces.map(({ box }) => box)) : null
  return pieces.every(({ box }) => {
    const x = (value: number) =>
      bounds.xMin +
      ((value - whole!.x1) / Math.max(1, whole!.x2 - whole!.x1)) *
        (bounds.xMax - bounds.xMin)
    const y = (value: number) =>
      bounds.yMax -
      ((value - whole!.y1) / Math.max(1, whole!.y2 - whole!.y1)) *
        (bounds.yMax - bounds.yMin)
    const ink = sampleInk(
      paths,
      { xMin: x(box.x1), xMax: x(box.x2), yMin: y(box.y2), yMax: y(box.y1) },
      GRID * SAMPLES
    )
    return (
      ink.reduce((sum, value) => sum + value, 0) >= MIN_PIECE_INK * ink.length
    )
  })
}

// Share of its place that a cut takes when nothing of it was lost.
const MIN_FILL = 0.7
// Of the em. Narrower places say too little.
const MIN_FILL_SIZE = 0.1

const fillsPlace = ({ sample: { slot, bounds } }: Cut, emHeight: number) => {
  const isFilled = (size: number, place: number) =>
    place <= MIN_FILL_SIZE * emHeight || size >= MIN_FILL * place
  return (
    isFilled(bounds.xMax - bounds.xMin, slot.xMax - slot.xMin) &&
    isFilled(bounds.yMax - bounds.yMin, slot.yMax - slot.yMin)
  )
}

const MAX_UNLIKE_ALONE = 0.4

// With other outlines than the character that the part is, and another look.
const isUnlikeAlone = (
  { paths, sample }: Cut,
  alone: DrawnCharacter | undefined
) => {
  const bounds = alone && getPathsBounds(alone.paths)
  return (
    Boolean(bounds) &&
    paths.length !== alone!.paths.length &&
    differenceOf(
      describeShape(paths, sample.bounds),
      describeShape(alone!.paths, bounds!)
    ) > MAX_UNLIKE_ALONE
  )
}

const measureOverlap = (parts: AssembledPart[], box: Rect) => {
  const inks = parts.map(({ paths }) => sampleInk(paths, box, OVERLAP_GRID))
  const sizes = inks.map((ink) => ink.reduce((sum, value) => sum + value, 0))
  let overlap = 0
  inks.forEach((ink, index) =>
    inks.slice(0, index).forEach((other, otherIndex) => {
      const shared = ink.reduce((sum, value, at) => sum + value * other[at]!, 0)
      overlap = Math.max(
        overlap,
        shared / Math.max(1, Math.min(sizes[index]!, sizes[otherIndex]!))
      )
    })
  )
  return overlap
}

export const differenceOf = (left: number[], right: number[]) => {
  let difference = 0
  let total = 1
  left.forEach((value, index) => {
    difference += Math.abs(value - right[index]!)
    total += value + right[index]!
  })
  return difference / total
}

// GlyphWiki sometimes names a part that the font draws as another one, so a
// cut that looks unlike the others comes last.
const rankCuts = (cuts: Cut[]) => {
  const shapes = cuts.map(({ paths, sample }) =>
    describeShape(paths, sample.bounds)
  )
  return cuts
    .map((cut, index) => {
      const differences = shapes.flatMap((shape, other) =>
        other === index ? [] : differenceOf(shapes[index]!, shape)
      )
      return {
        cut,
        rank:
          cut.cost +
          (differences.length > 0 ? SHAPE_WEIGHT * medianOf(differences) : 0),
      }
    })
    .sort((left, right) => left.rank - right.rank)
    .map(({ cut }) => cut)
}

// How close the parts of the sources stand to the rest of their characters.
export const measureUsualGap = (cuts: Cut[]) => {
  const gaps = cuts
    .map(({ host, paths }) =>
      measureGap(
        paths,
        host.filter((path) => !paths.includes(path))
      )
    )
    .filter(Number.isFinite)
  return gaps.length > 0 ? medianOf(gaps) : 0
}

export interface PlacedPart {
  layout: LayoutPart
  cuts: Cut[]
  isChosen: boolean
  // As the font has it by itself.
  alone?: DrawnCharacter
  certaintyOf: (cut: Cut) => number
}

export interface FoundParts {
  placed: PlacedPart[]
  missing: LayoutPart[]
}

// The sources of each part, the best first.
export const findParts = async (input: AssemblyInput): Promise<FoundParts> => {
  const { compositionMap, toForm, verticalBox } = input
  const drawn = [...input.drawnCharacters].filter(
    (character) => character !== input.character
  )
  const missing: LayoutPart[] = []

  const place = async (
    layout: LayoutPart[],
    depth: number
  ): Promise<PlacedPart[]> => {
    const sourcesByForm = listSources(
      input,
      drawn,
      new Set(layout.map(({ part }) => toForm(part)))
    )
    const plans = layout.map((planned) => {
      const best = new Map<string, Source>()
      const known = sourcesByForm.get(toForm(planned.part)) ?? []
      for (const { character, slot } of known) {
        const cost = costOf(slot.box, planned.slot)
        if (cost < (best.get(character)?.cost ?? Number.POSITIVE_INFINITY)) {
          best.set(character, { character, slot, cost })
        }
      }
      const { from, pieces } = planned
      if (from && pieces && !best.has(from) && drawn.includes(from)) {
        best.set(from, {
          character: from,
          slot: { form: planned.part, box: planned.slot, siblings: [] },
          cost: UNRELATED_COST,
        })
      }
      return {
        planned,
        sources: [...best.values()]
          .sort((left, right) => left.cost - right.cost)
          .filter(
            ({ character }, index) =>
              index < MAX_TRIED_SOURCES || character === planned.from
          ),
      }
    })
    const loaded = await input.loadCharacters([
      ...new Set(
        plans.flatMap(({ planned, sources }) => [
          ...(drawn.includes(planned.part) ? [planned.part] : []),
          ...sources.map(({ character }) => character),
        ])
      ),
    ])
    const placed: PlacedPart[] = []
    for (const { planned, sources } of plans) {
      const { part, slot, from } = planned
      const all = sources.flatMap(
        (source) =>
          cutSource(
            source,
            loaded.get(source.character),
            verticalBox,
            source.character === from ? planned : undefined
          ) ?? []
      )
      const chosen = all.find(({ character }) => character === from)
      const { likely, shareOf } = voteOnOutlines(all, loaded.get(part))
      const ranked = rankCuts(likely)
      const cuts = chosen
        ? [chosen, ...ranked.filter((cut) => cut !== chosen)]
        : ranked
      if (cuts.length > 0 && (chosen || !from)) {
        placed.push({
          layout: planned,
          cuts,
          isChosen: Boolean(chosen),
          alone: loaded.get(part),
          certaintyOf: (cut) =>
            holdsAllPieces(cut, compositionMap.get(part)) &&
            fillsPlace(cut, verticalBox.top - verticalBox.bottom) &&
            !isUnlikeAlone(cut, loaded.get(part))
              ? shareOf(cut)
              : 0,
        })
        continue
      }
      const nested = compositionMap.get(part)
      if (nested && !from && !planned.box && depth < 3) {
        const union = unionBoxes(nested.map((inner) => inner.box))
        placed.push(
          ...(await place(
            nested.map((inner) => ({
              part: inner.char,
              slot: composeNestedPartBox(slot, union, inner.box),
              within: [...(planned.within ?? []), { part, slot }],
            })),
            depth + 1
          ))
        )
      } else {
        missing.push(planned)
      }
    }
    return placed
  }

  return { placed: await place(input.layout, 1), missing }
}

// `picks` are the places of other sources than the best in the lists found.
export const composeParts = (
  { verticalBox, advanceWidth }: AssemblyInput,
  { placed, missing: notFound }: FoundParts,
  picks: ReadonlyArray<number | undefined> = []
): Assembly => {
  const missing = [...notFound]
  const emHeight = verticalBox.top - verticalBox.bottom
  const boxes = predictPartBoxes(
    placed.map(({ layout, cuts }) => ({
      slot: mapGlyphwikiBoxToFontUnits(layout.slot, advanceWidth, verticalBox),
      samples: cuts
        // Named pieces need not stand where the source should have the part.
        .filter(({ isPicked }) => !isPicked)
        .map(({ sample }) => sample),
    })),
    emHeight
  )
  const targetStems = findTargetStems(
    placed.flatMap(({ cuts }) => cuts.slice(0, STEM_SOURCES))
  )
  const fitCut = (cut: Cut, box: Rect, weight = 1) => {
    const stems = measureStemWidths(cut.paths)
    const { paths, scale, issues, isTrusted } = fitPart(cut.paths, box, {
      targetStems: stems
        ? {
            x: weight * limitWeightChange(targetStems?.x ?? stems.x, stems.x),
            y: weight * limitWeightChange(targetStems?.y ?? stems.y, stems.y),
          }
        : undefined,
    })
    return {
      cut,
      // Other sources of the same font tend to have as many points.
      isGood: isTrusted || issues.every((issue) => issue === 'manyNodes'),
      fitted: { box, paths, scale, issues },
    }
  }
  const parts: AssembledPart[] = []
  const usedCuts: Cut[] = []
  const otherCurves: LayoutPart[] = []
  for (const [
    index,
    { layout, cuts, isChosen, certaintyOf },
  ] of placed.entries()) {
    const box = layout.box ?? boxes[index]!
    const pick = picks[index]
    let fit = fitCut(cuts[pick ?? 0]!, box, layout.weight)
    for (const cut of isChosen || pick !== undefined
      ? []
      : cuts.slice(1, TRIED_FITS)) {
      if (fit.isGood) {
        break
      }
      const other = fitCut(cut, box, layout.weight)
      fit = other.isGood ? other : fit
    }
    const { cut, fitted } = fit
    if (
      !canShareLayer(
        parts.flatMap((other) => other.paths),
        fitted.paths
      )
    ) {
      missing.push(layout)
      otherCurves.push(layout)
      continue
    }
    parts.push({
      layout,
      from: cut.character,
      otherSources: cuts
        .filter((other) => other !== cut)
        .slice(0, OTHER_SOURCES)
        .map(({ character }) => character),
      outlines: cut.paths.map((path) => cut.host.indexOf(path)),
      certainty: certaintyOf(cut),
      ...fitted,
    })
    usedCuts.push(cut)
  }

  const minGap =
    CLOSE_SHARE *
    measureUsualGap(placed.flatMap(({ cuts }) => cuts.slice(0, OTHER_SOURCES)))
  for (let round = 0; round < MAX_SPACING_ROUNDS; round += 1) {
    const moved = pullPartsApart(
      parts.map(({ layout, box, paths }) => ({
        box,
        paths,
        isFixed: Boolean(layout.box),
      })),
      minGap
    )
    if (moved.size === 0) {
      break
    }
    for (const [index, box] of moved) {
      const part = parts[index]!
      const { fitted } = fitCut(usedCuts[index]!, box, part.layout.weight)
      if (fitted.issues.every((issue) => part.issues.includes(issue))) {
        Object.assign(part, fitted)
      }
    }
  }
  return {
    parts,
    missing,
    otherCurves,
    overlap: measureOverlap(parts, {
      xMin: 0,
      xMax: advanceWidth,
      yMin: verticalBox.bottom,
      yMax: verticalBox.top,
    }),
  }
}

export const assembleGlyph = async (input: AssemblyInput) =>
  composeParts(input, await findParts(input))
