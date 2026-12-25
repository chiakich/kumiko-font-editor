// Finds the cuts that hold all of a part and nothing else. Cuts of the same
// kind of place all go wrong in the same way, so that they agree is not enough.

import type { PathData } from '@/domain'
import { getPathsBounds, type Rect } from '@/lib/components/componentAssembly'
import {
  costOf,
  cutSource,
  describeShape,
  differenceOf,
  listSources,
  type AssemblyInput,
  type Cut,
  type PlacedPart,
  type Source,
} from '@/lib/components/glyphAssembly'
import { findNeighbours, type PartSlot } from '@/lib/components/radicalForms'

// How far the sides of an outline may be off, as a share of the part.
const MAX_SHIFT = 0.2
// How much of the ink may be elsewhere.
const MAX_UNLIKE = 0.35
// Where the place is too unlike, a part is drawn in another way.
const MAX_COST = 0.5
// Of the best sources of a part.
const MAX_CHECKED = 6
const MAX_NEIGHBOUR_SOURCES = 6

const SIDES = ['xMin', 'yMin', 'xMax', 'yMax'] as const

const listPlaces = (paths: PathData[]): Rect[] => {
  const whole = getPathsBounds(paths)
  if (!whole) return []
  const width = Math.max(1, whole.xMax - whole.xMin)
  const height = Math.max(1, whole.yMax - whole.yMin)
  return paths.flatMap((path) => {
    const bounds = getPathsBounds([path])
    return bounds
      ? {
          xMin: (bounds.xMin - whole.xMin) / width,
          xMax: (bounds.xMax - whole.xMin) / width,
          yMin: (bounds.yMin - whole.yMin) / height,
          yMax: (bounds.yMax - whole.yMin) / height,
        }
      : []
  })
}

interface Build {
  places: Rect[]
  shape: number[]
}

const describe = (paths: PathData[]): Build => {
  const bounds = getPathsBounds(paths)
  return {
    places: listPlaces(paths),
    shape: bounds ? describeShape(paths, bounds) : [],
  }
}

const areaOf = ({ xMin, xMax, yMin, yMax }: Rect) =>
  (xMax - xMin) * (yMax - yMin)

const hasPlaces = ({ places: left }: Build, { places: right }: Build) => {
  if (left.length !== right.length) return false
  const open = [...right]
  return left
    .toSorted((a, b) => areaOf(b) - areaOf(a))
    .every((place) => {
      const shifts = open.map((other) =>
        Math.max(...SIDES.map((side) => Math.abs(place[side] - other[side])))
      )
      const nearest = shifts.indexOf(Math.min(...shifts))
      return shifts[nearest]! <= MAX_SHIFT && open.splice(nearest, 1)
    })
}

const isAlike = (left: Build, right: Build) =>
  hasPlaces(left, right) && differenceOf(left.shape, right.shape) <= MAX_UNLIKE

interface Kin {
  cut: Cut
  // Characters with the same part around it are one witness.
  family: string
  beside: PartSlot[]
  build: Build
}

// Those with as many outlines as most of the families have.
const listUsual = (cuts: Cut[], familyOf: (cut: Cut) => string) => {
  const families = new Map<number, Set<string>>()
  for (const cut of cuts) {
    const count = cut.paths.length
    families.set(count, (families.get(count) ?? new Set()).add(familyOf(cut)))
  }
  const [most, next] = [...families].sort((a, b) => b[1].size - a[1].size)
  return most && most[1].size >= 2 && most[1].size > 2 * (next?.[1].size ?? 0)
    ? cuts.filter(({ paths }) => paths.length === most[0])
    : []
}

export const proveCuts = async (
  input: AssemblyInput,
  placed: PlacedPart[]
): Promise<ReadonlySet<Cut>> => {
  const { compositionMap, toForm, verticalBox } = input
  const proven = new Set<Cut>()
  const toCheck: Array<{ part: string; kin: Kin }> = []

  for (const { layout, cuts: all, alone } of placed) {
    const cuts = all.filter(({ cost }) => cost <= MAX_COST)
    const kins = cuts.map((cut): Kin => {
      const { character, slot } = cut
      // Nothing is beside a part that is the character, though its own first
      // part may fill the same box.
      const found =
        slot.siblings.length > 0
          ? findNeighbours(compositionMap, character, slot)
          : null
      return {
        cut,
        family: found?.parent ?? cut.character,
        beside: found?.beside ?? [],
        build: describe(cut.paths),
      }
    })
    const familiesOf = ({ build }: Kin) =>
      new Set(
        kins.flatMap((other) =>
          isAlike(build, other.build) ? other.family : []
        )
      )
    const wanted = alone && describe(alone.paths)
    const alike = kins.filter(({ build }) => wanted && isAlike(build, wanted))
    // The character by itself may be half drawn too.
    if (alike.some(({ beside }) => beside.length > 0)) {
      alike.forEach(({ cut }) => proven.add(cut))
    }
    toCheck.push(
      ...kins
        .filter(
          (kin) =>
            !proven.has(kin.cut) &&
            kin.beside.length > 0 &&
            // As a radical it may have another shape, but not other outlines.
            (!wanted || hasPlaces(kin.build, wanted)) &&
            familiesOf(kin).size >= 2
        )
        .slice(0, MAX_CHECKED)
        .map((kin) => ({ part: toForm(layout.part), kin }))
    )
  }
  if (toCheck.length === 0) return proven

  // What is left of a character tells whether a stroke went to the neighbour.
  const sources = listSources(
    input,
    [...input.drawnCharacters],
    new Set(
      toCheck.flatMap(({ kin }) => kin.beside.map(({ form }) => toForm(form)))
    )
  )
  const holds = (character: string, part: string, depth = 0): boolean =>
    toForm(character) === part ||
    (depth < 3 &&
      (compositionMap.get(character) ?? []).some(({ char }) =>
        holds(char, part, depth + 1)
      ))
  const pickSources = ({ form, box }: PartSlot, part: string) =>
    (sources.get(toForm(form)) ?? [])
      .filter(
        ({ character, slot }) =>
          slot.siblings.length > 0 &&
          character !== input.character &&
          !holds(character, part)
      )
      .map((source) => ({ ...source, cost: costOf(source.slot.box, box) }))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, MAX_NEIGHBOUR_SOURCES)
  const neighbours = toCheck.flatMap(({ part, kin }) =>
    kin.beside.map((slot) => ({ slot, sources: pickSources(slot, part) }))
  )
  const drawn = new Set(input.drawnCharacters)
  const loaded = await input.loadCharacters([
    ...new Set([
      ...toCheck.map(({ kin }) => kin.cut.character),
      ...neighbours.flatMap(({ slot, sources: found }) => [
        ...(drawn.has(slot.form) && slot.form !== input.character
          ? [slot.form]
          : []),
        ...found.map(({ character }) => character),
      ]),
    ]),
  ])
  const cut = (source: Source) =>
    cutSource(source, loaded.get(source.character), verticalBox)
  const usual = new Map(
    neighbours.map(({ slot, sources: found }) => {
      const alone = loaded.get(slot.form)
      return [
        slot,
        alone
          ? [describe(alone.paths)]
          : listUsual(
              found.flatMap((source) => cut(source) ?? []),
              ({ character, slot: place }) =>
                findNeighbours(compositionMap, character, place)?.parent ??
                character
            ).map(({ paths }) => describe(paths)),
      ]
    })
  )
  for (const { kin } of toCheck) {
    const { character, host, paths } = kin.cut
    const rest = kin.beside.map((slot) => {
      const left = cut({ character, slot, cost: 0 })
      const build = left && describe(left.paths)
      return build && usual.get(slot)!.some((other) => hasPlaces(build, other))
        ? left.paths.length
        : Number.NaN
    })
    if (
      rest.reduce((sum, count) => sum + count, paths.length) === host.length
    ) {
      proven.add(kin.cut)
    }
  }
  return proven
}
