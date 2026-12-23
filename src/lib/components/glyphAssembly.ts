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
  keepConsistentCuts,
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
  // How much heavier the strokes get than those of the font.
  weight?: number
}

export interface AssembledPart {
  layout: LayoutPart
  from: string
  otherSources: string[]
  box: Rect
  scale: { x: number; y: number }
  issues: PartScalingIssue[]
  paths: PathData[]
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

interface Source {
  character: string
  slot: PartSlot
  cost: number
}

interface Cut {
  character: string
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
const costOf = (from: GlyphwikiPartBox, to: GlyphwikiPartBox) => {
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

const listSources = (
  input: AssemblyInput,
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

const cutSource = (
  { character, slot, cost }: Source,
  drawn: DrawnCharacter | undefined,
  verticalBox: FontVerticalBox,
  pieces?: number[]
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

const medianOf = (values: number[]) =>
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
const limitWeightChange = (target: number, source: number) =>
  target / source > MAX_WEIGHT_CHANGE || source / target > MAX_WEIGHT_CHANGE
    ? source
    : target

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
const describeShape = ({ paths, sample }: Cut) => {
  const cells = new Array<number>(GRID * GRID).fill(0)
  const count = GRID * SAMPLES
  sampleInk(paths, sample.bounds, count).forEach((ink, index) => {
    const row = Math.floor(index / count / SAMPLES)
    const column = Math.floor((index % count) / SAMPLES)
    cells[row * GRID + column]! += ink
  })
  return cells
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

const differenceOf = (left: number[], right: number[]) => {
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
  const shapes = cuts.map(describeShape)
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
const measureUsualGap = (cuts: Cut[]) => {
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

interface PlacedPart {
  layout: LayoutPart
  cuts: Cut[]
  isChosen: boolean
}

export const assembleGlyph = async (
  input: AssemblyInput
): Promise<Assembly> => {
  const { compositionMap, toForm, verticalBox, advanceWidth } = input
  const drawn = [...input.drawnCharacters].filter(
    (character) => character !== input.character
  )
  const emHeight = verticalBox.top - verticalBox.bottom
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
        plans.flatMap(({ sources }) =>
          sources.map(({ character }) => character)
        )
      ),
    ])
    const placed: PlacedPart[] = []
    for (const { planned, sources } of plans) {
      const { part, slot, from, pieces } = planned
      const all = sources.flatMap(
        (source) =>
          cutSource(
            source,
            loaded.get(source.character),
            verticalBox,
            source.character === from ? pieces : undefined
          ) ?? []
      )
      const chosen = all.find(({ character }) => character === from)
      const ranked = rankCuts(keepConsistentCuts(all, null))
      const cuts = chosen
        ? [chosen, ...ranked.filter((cut) => cut !== chosen)]
        : ranked
      if (cuts.length > 0 && (chosen || !from)) {
        placed.push({
          layout: planned,
          cuts,
          isChosen: Boolean(chosen),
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

  const placed = await place(input.layout, 1)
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
  for (const [index, { layout, cuts, isChosen }] of placed.entries()) {
    const box = layout.box ?? boxes[index]!
    let fit = fitCut(cuts[0]!, box, layout.weight)
    for (const cut of isChosen ? [] : cuts.slice(1, TRIED_FITS)) {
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
