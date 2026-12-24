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
  // Null leaves the weight to the character and the font.
  next: { weight: StrokeWeight | null; cut: StrokeCut }
  // By master.
  fontWeights: Record<string, StrokeWeight> | null
  // What the brush drew last. Measured from its uneven strokes, the weight
  // would drift from one to the next.
  brushed: { glyphId: string; weight: StrokeWeight } | null
  // The point of a centre line that was clicked last. It is only that point
  // while the line has as many.
  activePoint: ActiveStrokePoint | null
  drawing: StrokeDrawing | null
}

export const useStrokeState = create<StrokeState>(() => ({
  penMode: 'pen',
  next: { weight: null, cut: 'square' },
  fontWeights: null,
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
