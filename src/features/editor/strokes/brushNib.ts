import { create } from 'zustand'
import { stepBrushSize } from '@/features/editor/strokes/brushSize'
import {
  getBrushWeight,
  getUsualBrushWeight,
} from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import type { Point } from '@/lib/curves/bezier'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'

interface BrushNib {
  // Shown wherever the pointer is, with its size.
  isSizing: boolean
  // Where it stays while the hand that moves changes its size.
  at: Point | 'middle' | null
}

export const useBrushNib = create<BrushNib>(() => ({
  isSizing: false,
  at: null,
}))

const SHOWN_MS = 900

let isHeld = false
let timer: ReturnType<typeof setTimeout> | undefined

const show = () => {
  clearTimeout(timer)
  if (!useBrushNib.getState().isSizing) {
    useBrushNib.setState({ isSizing: true })
  }
  if (isHeld) return
  timer = setTimeout(() => useBrushNib.setState({ isSizing: false }), SHOWN_MS)
}

export const holdBrushNib = (at: Point | 'middle') => {
  isHeld = true
  useBrushNib.setState({ at })
  show()
}

export const releaseBrushNib = () => {
  isHeld = false
  useBrushNib.setState({ at: null })
  show()
}

export const setBrushWeight = (glyphId: string, weight: StrokeWeight) => {
  const usual = getUsualBrushWeight(glyphId)
  const isUsual = usual.x === weight.x && usual.y === weight.y
  useStrokeState.setState(({ next }) => ({
    // Then it goes on following the character and the font.
    next: { ...next, weight: isUsual ? null : weight },
  }))
  show()
}

// The same places on every keyboard, and with another input method.
const DIRECTIONS: Record<string, 1 | -1> = {
  '[': -1,
  ']': 1,
  BracketLeft: -1,
  BracketRight: 1,
}

export const handleBrushKey = (
  { key, code, altKey, ctrlKey, metaKey }: KeyboardEvent,
  glyphId: string | null,
  toolId: string
) => {
  const direction = DIRECTIONS[key] ?? DIRECTIONS[code]
  if (toolId !== 'brush' || !glyphId || !direction) return false
  if (altKey || ctrlKey || metaKey) return false
  setBrushWeight(
    glyphId,
    stepBrushSize(
      getBrushWeight(glyphId),
      getUsualBrushWeight(glyphId),
      direction
    )
  )
  return true
}
