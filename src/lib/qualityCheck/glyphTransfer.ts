import type { PathData, PathNode } from '@/domain'
import type { ResolvedGlyph } from '@/lib/qualityCheck/resolvedGlyph'

// A whole font of node objects fills a gigabyte, so it is held as numbers: the
// node count and closedness of each contour, then x, y and kind of its nodes.
type PackedOutline = Float32Array | Float64Array

export interface PackedGlyph extends Omit<ResolvedGlyph, 'paths'> {
  outline: PackedOutline
}

export interface GlyphTransferChunk {
  glyphs: PackedGlyph[]
  removedIds: string[]
}

const OFF_CURVE = 0
const ON_CURVE = 1
const QUADRATIC_ON_CURVE = 2

const kindOf = (node: PathNode) => {
  if (node.kind === 'offcurve') return OFF_CURVE
  return node.segmentType === 'quadratic' ? QUADRATIC_ON_CURVE : ON_CURVE
}

const isExactInFloat32 = (value: number) => Math.fround(value) === value

export const packGlyph = ({ paths, ...rest }: ResolvedGlyph): PackedGlyph => {
  const numbers: number[] = []
  for (const { nodes, closed } of paths) {
    numbers.push(nodes.length, closed ? 1 : 0)
    for (const node of nodes) {
      numbers.push(node.x, node.y, kindOf(node))
    }
  }
  return {
    ...rest,
    outline: numbers.every(isExactInFloat32)
      ? Float32Array.from(numbers)
      : Float64Array.from(numbers),
  }
}

const unpackPaths = (outline: PackedOutline): PathData[] => {
  const paths: PathData[] = []
  let at = 0
  while (at < outline.length) {
    const count = outline[at]!
    const closed = outline[at + 1] === 1
    at += 2
    const nodes: PathNode[] = []
    for (let index = 0; index < count; index += 1, at += 3) {
      const kind = outline[at + 2]
      const place = { id: '', x: outline[at]!, y: outline[at + 1]! }
      nodes.push(
        kind === OFF_CURVE
          ? { ...place, kind: 'offcurve' }
          : {
              ...place,
              kind: 'oncurve',
              ...(kind === QUADRATIC_ON_CURVE && { segmentType: 'quadratic' }),
            }
      )
    }
    paths.push({ id: '', nodes, closed })
  }
  return paths
}

const holdGlyph = ({ outline, ...rest }: PackedGlyph): ResolvedGlyph => ({
  ...rest,
  get paths() {
    return unpackPaths(outline)
  },
})

export const applyGlyphTransfer = (
  held: Record<string, ResolvedGlyph>,
  { glyphs, removedIds }: GlyphTransferChunk
) => {
  for (const id of removedIds) {
    delete held[id]
  }
  for (const glyph of glyphs) {
    held[glyph.id] = holdGlyph(glyph)
  }
}
