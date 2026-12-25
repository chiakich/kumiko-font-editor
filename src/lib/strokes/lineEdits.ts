// Changes to the points of a centre line, for the same stroke in any master.

import type { StrokeNode } from '@/domain'
import type { Stroke } from '@/lib/strokes/stroke'
import {
  addLinePoint,
  listSegments,
  removeLinePoint,
  toggleLineCorner,
  type LinePlace,
} from '@/lib/strokes/strokeLine'

export interface LineEdit {
  // The line itself when there is nothing to change, null when it cannot be.
  change: (line: Stroke['line']) => Stroke['line'] | null
  // The line stays where it is, so its outline is still right.
  keepsShape: boolean
}

export const addPointAt = (
  place: Pick<LinePlace, 'segment' | 't'>
): LineEdit => ({
  change: (line) => addLinePoint(line, place)?.line ?? null,
  keepsShape: true,
})

// Without its handles the line is straight there.
export const removePointAt = (index: number): LineEdit => ({
  change: (line: StrokeNode[]) => {
    if (line[index]!.kind === 'oncurve') return removeLinePoint(line, index)
    const { from, to } = listSegments(line).find(
      (segment) => segment.from < index && index < segment.to
    )!
    return [...line.slice(0, from + 1), ...line.slice(to)]
  },
  keepsShape: false,
})

// Letting a point have a corner does not make one yet.
export const makePointSmooth = (
  index: number,
  isSmooth: boolean
): LineEdit => ({
  change: (line) =>
    Boolean(line[index]!.smooth) === isSmooth
      ? line
      : toggleLineCorner(line, index),
  keepsShape: !isSmooth,
})
