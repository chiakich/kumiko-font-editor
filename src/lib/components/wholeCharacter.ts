// Puts a whole character together from parts of the font, or says nothing
// when a person would have to repair it.

import type { PathData } from '@/domain'
import {
  composeParts,
  findParts,
  type AssembledPart,
  type Assembly,
  type AssemblyInput,
  type DrawnCharacter,
  type FoundParts,
  type LayoutPart,
} from '@/lib/components/glyphAssembly'
import type { GlyphwikiPartBox } from '@/lib/glyph/glyphwikiComposition'
import { proveCuts } from '@/lib/components/partProof'
import { measureGap } from '@/lib/components/partSpacing'

export interface WholeMaster {
  id: string
  advanceWidth: number
  // What it has already, which the others have to fit.
  drawn: PathData[]
}

export interface WholePart {
  // The place that it fills, after those of the larger parts around it.
  places: Array<{ form: string; box: GlyphwikiPartBox }>
  from: string
  paths: PathData[]
}

export interface WholeCharacter {
  // The master that was asked for comes first.
  layers: Array<{ masterId: string; advanceWidth: number; parts: WholePart[] }>
}

export interface WholeRequest extends Pick<
  AssemblyInput,
  'character' | 'compositionMap' | 'drawnCharacters' | 'toForm' | 'verticalBox'
> {
  masters: WholeMaster[]
  // One map for each of the masters.
  loadCharacters: (
    characters: string[]
  ) => Promise<Array<ReadonlyMap<string, DrawnCharacter>>>
  // Called between the tries, and fails when the answer is not needed any more.
  pause?: () => Promise<void>
}

const MAX_TRIES = 8

// Below this the part may have a stroke of its neighbour, or lack one.
const MIN_CERTAINTY = 0.4
// Shares of the em.
const MIN_GAP = 0.004
const MAX_OVERLAP = 0.003

const isDrawnWell = ({ parts, missing, overlap }: Assembly, emSize: number) =>
  parts.length > 0 &&
  missing.length === 0 &&
  overlap <= MAX_OVERLAP &&
  parts.every(
    ({ issues, certainty, paths }) =>
      issues.length === 0 &&
      certainty >= MIN_CERTAINTY &&
      paths.every(({ nodes }) =>
        nodes.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
      )
  ) &&
  parts.every(({ paths }, index) =>
    parts
      .slice(0, index)
      .every((other) => measureGap(paths, other.paths) >= MIN_GAP * emSize)
  )

// How the outlines are built, which masters must have in common.
const structureOf = ({ closed, nodes }: PathData) =>
  `${closed}${nodes.map((node) =>
    node.kind === 'offcurve' ? '-' : (node.segmentType ?? 'line')[0]
  )}`

const hasStructure = (paths: PathData[], structure: string[]) =>
  paths.length === structure.length &&
  paths.every((path, index) => structureOf(path) === structure[index])

// The sources that fit the outlines of another master, part by part.
const pickLike = (
  { placed }: FoundParts,
  trusted: number[][],
  drawn: PathData[]
) => {
  const structure = drawn.map(structureOf)
  let next = 0
  const picks: number[] = []
  for (const [part, { cuts }] of placed.entries()) {
    const pick = trusted[part]!.find((index) => {
      const { paths } = cuts[index]!
      return hasStructure(paths, structure.slice(next, next + paths.length))
    })
    if (pick === undefined) return null
    picks.push(pick)
    next += cuts[pick]!.paths.length
  }
  return next === structure.length ? picks : null
}

// The best sources first, then the next one for each of the parts.
const listPicks = (trusted: number[][]) => {
  const best = trusted.map(([first]) => first!)
  const depth = Math.max(0, ...trusted.map(({ length }) => length))
  return [
    best,
    ...Array.from({ length: Math.max(0, depth - 1) }, (_, step) =>
      trusted.flatMap((indices, part) =>
        step + 1 < indices.length ? [best.with(part, indices[step + 1]!)] : []
      )
    ).flat(),
  ]
}

const toPart = (
  { layout, from, paths }: AssembledPart,
  toForm: (part: string) => string
): WholePart => ({
  places: [...(layout.within ?? []), layout].map(({ part, slot }) => ({
    form: toForm(part),
    box: slot,
  })),
  from,
  paths: paths.map(({ id, closed, nodes }) => ({ id, closed, nodes })),
})

const pathsOf = ({ parts }: { parts: Array<{ paths: PathData[] }> }) =>
  parts.flatMap(({ paths }) => paths)

export const suggestWhole = async (
  request: WholeRequest
): Promise<WholeCharacter | null> => {
  const { compositionMap, masters, verticalBox } = request
  const [open, ...others] = masters
  const layout = (compositionMap.get(request.character) ?? []).map(
    ({ char, box }): LayoutPart => ({ part: char, slot: box })
  )
  if (!open || layout.length === 0) return null
  const emSize = verticalBox.top - verticalBox.bottom
  const loadedByMaster = masters.map(() => new Map<string, DrawnCharacter>())
  const asked = new Set<string>()
  const load = async (characters: string[]) => {
    const unknown = characters.filter((character) => !asked.has(character))
    if (unknown.length === 0) return
    unknown.forEach((character) => asked.add(character))
    const loaded = await request.loadCharacters(unknown)
    loaded.forEach((drawn, index) =>
      drawn.forEach((value, character) =>
        loadedByMaster[index]!.set(character, value)
      )
    )
  }
  const inputFor = (index: number, planned: LayoutPart[]): AssemblyInput => ({
    character: request.character,
    layout: planned,
    compositionMap,
    drawnCharacters: request.drawnCharacters,
    loadCharacters: async (characters) => {
      await load(characters)
      return loadedByMaster[index]!
    },
    toForm: request.toForm,
    advanceWidth: masters[index]!.advanceWidth,
    verticalBox,
  })

  const input = inputFor(0, layout)
  const found = await findParts(input)
  if (found.missing.length > 0) return null
  const proven = await proveCuts(input, found.placed)
  // The sources of each part that can be trusted, the best first.
  const trusted = found.placed.map(({ cuts, certaintyOf }) =>
    cuts.flatMap((cut, index) =>
      proven.has(cut) && certaintyOf(cut) >= MIN_CERTAINTY ? [index] : []
    )
  )
  if (trusted.some((indices) => indices.length === 0)) return null

  // The same outlines of the same characters in another master. Null when they
  // do not go together there.
  const follow = async (assembly: Assembly, index: number) => {
    const { drawn } = masters[index]!
    if (drawn.length > 0) {
      const structure = drawn.map(structureOf)
      return hasStructure(pathsOf(assembly), structure) ? [] : null
    }
    const sources = assembly.parts.map(({ from }) => from)
    await load(sources)
    // Without them it is still to be drawn, as it was before.
    if (!sources.every((from) => loadedByMaster[index]!.has(from))) return []
    const planned = inputFor(
      index,
      assembly.parts.map(({ layout: part, from, outlines }) => ({
        ...part,
        from,
        outlines,
      }))
    )
    const other = composeParts(planned, await findParts(planned))
    return isDrawnWell(other, emSize) &&
      hasStructure(pathsOf(other), pathsOf(assembly).map(structureOf))
      ? [other]
      : null
  }

  const drawnMaster = others.find(({ drawn }) => drawn.length > 0)
  const like = drawnMaster && pickLike(found, trusted, drawnMaster.drawn)
  if (drawnMaster && !like) return null

  for (const picks of like ? [like] : listPicks(trusted).slice(0, MAX_TRIES)) {
    await request.pause?.()
    const assembly = composeParts(input, found, picks)
    if (!isDrawnWell(assembly, emSize)) continue
    const followed = await Promise.all(
      others.map((_, index) => follow(assembly, index + 1))
    )
    if (followed.includes(null)) continue
    return {
      layers: [[assembly], ...followed].flatMap((layers, index) =>
        layers!.map(({ parts }) => ({
          masterId: masters[index]!.id,
          advanceWidth: masters[index]!.advanceWidth,
          parts: parts.map((part) => toPart(part, request.toForm)),
        }))
      ),
    }
  }
  return null
}
