import type { PathData } from '@/domain'
import {
  cutPartFromCharacter,
  type PartFrame,
} from '@/lib/components/partReplacement'
import {
  composeNestedPartBox,
  unionBoxes,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'

export interface CharacterPart {
  char: string
  paths: PathData[]
}

type Composition = ReadonlyMap<string, GlyphwikiPartPlacement[]>

// Null unless every part is found and every contour belongs to one of them.
const splitUp = (
  paths: PathData[],
  parts: GlyphwikiPartPlacement[],
  frame: PartFrame
): PathData[][] | null => {
  const groups = parts.map(({ char, box }, index) =>
    cutPartFromCharacter(
      paths,
      {
        form: char,
        box,
        siblings: parts
          .filter((_, other) => other !== index)
          .map((other) => other.box),
      },
      frame
    )
  )
  const found = groups.flatMap((group) => group ?? [])
  return groups.every((group) => group?.length) &&
    found.length === paths.length &&
    new Set(found).size === paths.length
    ? (groups as PathData[][])
    : null
}

const MAX_DEPTH = 2

// The parts that hold all of these contours, the biggest first.
export const findPartsOf = (
  wanted: PathData[],
  all: PathData[],
  character: string,
  composition: Composition,
  frame: PartFrame
): CharacterPart[] => {
  const found: CharacterPart[] = []
  let paths = all.filter(({ nodes }) => nodes.length > 0)
  let parts = composition.get(character)
  while (parts && wanted.length > 0 && found.length < MAX_DEPTH) {
    const groups = splitUp(paths, parts, frame)
    const index =
      groups?.findIndex((group) =>
        wanted.every((path) => group.includes(path))
      ) ?? -1
    const part = parts[index]
    if (!groups || !part) break
    paths = groups[index]!
    found.push({ char: part.char, paths })
    const inner = composition.get(part.char)
    const union = inner && unionBoxes(inner.map(({ box }) => box))
    parts = inner?.map((placement) => ({
      ...placement,
      box: composeNestedPartBox(part.box, union!, placement.box),
    }))
  }
  return found
}
