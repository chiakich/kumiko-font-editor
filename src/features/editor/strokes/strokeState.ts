import { create } from 'zustand'
import type { StrokeCut } from '@/domain'
import type { Point } from '@/lib/curves/bezier'
import { setHasDrawnStroke } from '@/lib/preferences/strokeHint'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'

export type PenMode = 'pen' | 'stroke'

// A stroke that is being set point by point.
export interface StrokeDrawing {
  glyphId: string
  layerId: string
  // Null while there is only its first point.
  pathId: string | null
  start: Point
}

export interface ActiveStrokePoint {
  pathId: string
  index: number
  count: number
  // Put there by the button, and not clicked since.
  isNew?: boolean
}

interface StrokeState {
  penMode: PenMode
  // Whose ends were chosen and measured.
  projectId: string | null
  // Null leaves the weight to the character and the font, the cut to the font.
  next: { weight: StrokeWeight | null; cut: StrokeCut | null }
  // By master.
  fontWeights: Record<string, StrokeWeight> | null
  // Null while it is not known, and where the font has no usual one.
  fontEnd: 'flat' | 'round' | null
  // Where the brush drew last, and what was usual there before. Measured from
  // its uneven strokes, that would drift from one to the next.
  brushed: { glyphId: string; usual: StrokeWeight } | null
  // The point of a centre line that was clicked last. It is only that point
  // while the line has as many.
  activePoint: ActiveStrokePoint | null
  drawing: StrokeDrawing | null
}

export const useStrokeState = create<StrokeState>(() => ({
  penMode: 'pen',
  projectId: null,
  next: { weight: null, cut: null },
  fontWeights: null,
  fontEnd: null,
  brushed: null,
  activePoint: null,
  drawing: null,
}))

export const setActiveStrokePoint = (activePoint: ActiveStrokePoint | null) => {
  if (activePoint || useStrokeState.getState().activePoint) {
    useStrokeState.setState({ activePoint })
  }
}

export const finishDrawing = () => {
  const { drawing } = useStrokeState.getState()
  if (drawing?.pathId) setHasDrawnStroke(true)
  if (drawing) {
    useStrokeState.setState({ drawing: null })
  }
}
