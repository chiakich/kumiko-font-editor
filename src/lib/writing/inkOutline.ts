import type { PathNode } from '@/domain'
import { outlineSides, type OutlineOptions } from '@/lib/strokes/strokeOutline'
import type { Ink } from '@/lib/writing/ink'
import { traceInk } from '@/lib/writing/inkEdge'

// The contours of a written stroke: one, and another for each hole in a loop.
export const outlineInk = (
  ink: Ink,
  options: OutlineOptions & { isClockwise?: boolean }
): PathNode[][] =>
  traceInk(ink).flatMap((sides) => {
    const nodes = outlineSides(sides, options)
    return nodes ? [nodes] : []
  })
