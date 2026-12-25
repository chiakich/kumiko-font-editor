import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { readContour, writeContour, type Contour } from '@/lib/curves/contour'
import {
  hasCurveSelection,
  isPathSelected,
  keepExisting,
  listFittingLayers,
  listSelectedSegments,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import type { CurveKind } from '@/lib/curves/simplify/fitPoints'
import { makeRoomReader } from '@/lib/curves/simplify/room'
import {
  countNodes,
  prepareSimplify,
  type Simplify,
} from '@/lib/curves/simplify/simplifyContours'
import { isCoarsePicture } from '@/lib/curves/simplify/stairs'
import { getStroke } from '@/lib/strokes/stroke'

// Units off in an em of 1000, from exact to simple.
export const LEAST_TOLERANCE = 0.25
export const USUAL_TOLERANCE = 1
export const MOST_TOLERANCE = 6

export interface GlyphSimplifyOptions {
  unitsPerEm: number
  // Of the curves in an outline that only has lines.
  fallbackKind: CurveKind
  isForAllMasters?: boolean
}

export interface SimplifiedGlyph {
  // By layer.
  paths: Record<string, PathData[]>
  // Points and handles of the parts that it is about.
  before: number
  after: number
  contours: number
  // In font units, at the points that there were.
  error: number
}

export interface GlyphSimplifier {
  layers: GlyphLayerData[]
  before: number
  // Whether some outline goes round large dots, which none of this can help.
  hasStairs: () => boolean
  // Null when nothing can be gained.
  simplify: (tolerance: number) => SimplifiedGlyph | null
}

const readKind = (paths: PathData[]): CurveKind | null => {
  for (const path of paths) {
    const segments = readContour(path)?.segments ?? []
    if (segments.some(({ kind }) => kind === 'quadratic')) return 'quadratic'
    if (segments.some(({ kind }) => kind === 'cubic')) return 'cubic'
  }
  return null
}

// Points and handles of a part, with its ends.
const countSelected = (
  { path, knots, segments }: Contour,
  picked: ReadonlySet<number>
) => {
  const ends = new Set<number>()
  let handles = 0
  for (const index of picked) {
    ends.add(index)
    ends.add(path.closed ? (index + 1) % knots.length : index + 1)
    handles += segments[index]!.handles.length
  }
  return ends.size + handles
}

// Reads the outlines once, so that one tolerance after the other is quick. The
// same points go in every master that this layer fits, or in none.
export const readGlyphSimplifier = (
  glyph: GlyphData,
  layer: GlyphLayerData,
  selection: CurveSelection | null,
  { unitsPerEm, fallbackKind, isForAllMasters = true }: GlyphSimplifyOptions
): GlyphSimplifier => {
  const present = selection && keepExisting(selection, layer.paths)
  const scope = present && hasCurveSelection(present) ? present : null
  const layers = [
    layer,
    ...(isForAllMasters ? listFittingLayers(glyph, layer) : []),
  ]
  const kind = readKind(layer.paths) ?? fallbackKind
  const readers = layers.map(({ paths }) => {
    let reader: ReturnType<typeof makeRoomReader> | null = null
    return () => (reader ??= makeRoomReader(paths, unitsPerEm))
  })
  let before = 0
  const contours = layer.paths.flatMap((path, index) => {
    if (selection?.lockedPathIds?.has(path.id)) return []
    if (scope && !isPathSelected(path, scope)) return []
    // The centre line is what one edits there.
    if (layers.some(({ paths }) => getStroke(paths[index]!))) return []
    const same = layers.flatMap(({ paths }) => readContour(paths[index]!) ?? [])
    const picked =
      scope && same[0] ? listSelectedSegments(same[0], scope) : null
    // A point or two stand for their contour.
    const isPart =
      picked !== null &&
      picked.size > 2 &&
      picked.size < same[0]!.segments.length
    before += isPart ? countSelected(same[0]!, picked) : path.nodes.length
    if (same.length < layers.length) return []
    let simplify: Simplify | null | undefined
    const run: Simplify = (tolerance) => {
      simplify ??= prepareSimplify(same, {
        fallbackKind: kind,
        ...(isPart && { isHeld: (segment) => !picked.has(segment) }),
        readRoom: (master, points) => readers[master]!()(index, points),
      })
      return simplify?.(tolerance) ?? null
    }
    return [{ index, contour: same[0]!, size: countNodes(same[0]!), run }]
  })
  return {
    layers,
    before,
    hasStairs: () => contours.some(({ contour }) => isCoarsePicture(contour)),
    simplify: (tolerance) => {
      const paths = layers.map((one) => one.paths)
      let after = before
      let changed = 0
      let error = 0
      for (const { index, size, run } of contours) {
        const result = run((tolerance * unitsPerEm) / 1000)
        if (!result) continue
        const { contours: results } = result
        error = Math.max(error, result.error)
        changed += 1
        after += countNodes(results[0]!) - size
        results.forEach((contour, master) => {
          paths[master] = paths[master]!.with(index, writeContour(contour))
        })
      }
      return changed > 0
        ? {
            paths: Object.fromEntries(
              layers.map(({ id }, master) => [id, paths[master]!])
            ),
            before,
            after,
            contours: changed,
            error,
          }
        : null
    },
  }
}
