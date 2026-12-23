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
import { fitPart, type PartScalingIssue } from '@/lib/components/partScaling'
import {
  measureStemWidths,
  type StemWidths,
} from '@/lib/components/partScaling/stems'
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
const SIDES = ['xMin', 'yMin', 'xMax', 'yMax'] as const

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
  bounds: Rect
  slotRect: Rect
  isWhole: boolean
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

const cutSource = (
  { character, slot, cost }: Source,
  drawn: DrawnCharacter | undefined,
  verticalBox: FontVerticalBox
): Cut | null => {
  if (!drawn) {
    return null
  }
  const frame = { advanceWidth: drawn.advanceWidth, verticalBox }
  const isWhole = slot.siblings.length === 0
  const paths = isWhole
    ? drawn.paths
    : cutPartFromCharacter(drawn.paths, slot, frame)
  const bounds = paths && getPathsBounds(paths)
  return bounds
    ? {
        character,
        cost,
        host: drawn.paths,
        paths,
        bounds,
        isWhole,
        slotRect: mapGlyphwikiBoxToFontUnits(
          slot.box,
          drawn.advanceWidth,
          verticalBox
        ),
      }
    : null
}

const WHOLE_WEIGHT = 0.1
const lengthOf = (rect: Rect, side: (typeof SIDES)[number]) =>
  side.startsWith('x') ? rect.xMax - rect.xMin : rect.yMax - rect.yMin

// How the font fills such a slot, learned from where it drew the part before.
const predictBox = (target: Rect, cuts: Cut[], emHeight: number): Rect => {
  const box = { ...target }
  for (const side of SIDES) {
    let total = 0
    let weights = 0
    for (const { bounds, slotRect, cost, isWhole } of cuts) {
      // A whole character has the margins of a character, not of a part.
      const weight =
        (Math.exp(-((cost / 0.15) ** 2)) + 1e-6) * (isWhole ? WHOLE_WEIGHT : 1)
      const ratio = Math.min(
        1,
        lengthOf(target, side) / lengthOf(slotRect, side)
      )
      total += weight * ratio * (bounds[side] - slotRect[side])
      weights += weight
    }
    box[side] += Math.max(
      -0.1 * emHeight,
      Math.min(0.1 * emHeight, total / weights)
    )
  }
  return box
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
const describeShape = ({ paths, bounds }: Cut) => {
  const cells = new Array<number>(GRID * GRID).fill(0)
  const count = GRID * SAMPLES
  sampleInk(paths, bounds, count).forEach((ink, index) => {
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

interface PlacedPart {
  layout: LayoutPart
  box: Rect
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
      const { part, slot, from } = planned
      const all = sources.flatMap(
        (source) =>
          cutSource(source, loaded.get(source.character), verticalBox) ?? []
      )
      const chosen = all.find(({ character }) => character === from)
      const ranked = rankCuts(keepConsistentCuts(all, null))
      const cuts = chosen
        ? [chosen, ...ranked.filter((cut) => cut !== chosen)]
        : ranked
      if (cuts.length > 0 && (chosen || !from)) {
        const target = mapGlyphwikiBoxToFontUnits(
          slot,
          advanceWidth,
          verticalBox
        )
        placed.push({
          layout: planned,
          box: planned.box ?? predictBox(target, cuts, emHeight),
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
  const targetStems = findTargetStems(
    placed.flatMap(({ cuts }) => cuts.slice(0, STEM_SOURCES))
  )
  const parts: AssembledPart[] = []
  const otherCurves: LayoutPart[] = []
  for (const { layout, box, cuts, isChosen } of placed) {
    const tryFit = (cut: Cut) => {
      const stems = measureStemWidths(cut.paths)
      return {
        cut,
        ...fitPart(cut.paths, box, {
          targetStems:
            stems && targetStems
              ? {
                  x: limitWeightChange(targetStems.x, stems.x),
                  y: limitWeightChange(targetStems.y, stems.y),
                }
              : undefined,
        }),
      }
    }
    let fit = tryFit(cuts[0]!)
    for (const cut of isChosen ? [] : cuts.slice(1, TRIED_FITS)) {
      if (fit.isTrusted) {
        break
      }
      const other = tryFit(cut)
      fit = other.isTrusted ? other : fit
    }
    const { cut, paths, scale, issues } = fit
    if (
      !canShareLayer(
        parts.flatMap((other) => other.paths),
        paths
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
      box,
      scale,
      issues,
      paths,
    })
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
