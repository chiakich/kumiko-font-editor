import { create } from 'zustand'
import { toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'

interface PenInput {
  // Once there is a pen, only it draws and fingers move the canvas.
  hasPen: boolean
  // Whether what draws can tell how hard it is pressed, as far as is known.
  hasPressure: boolean
  // A pen has drawn that could not.
  isPenPlain: boolean
}

export const usePenInput = create<PenInput>(() => ({
  hasPen: false,
  hasPressure: false,
  isPenPlain: false,
}))

// Someone who still writes knows why the finger does not.
const PEN_AWAY_MS = 20_000

let lastPenTime = 0
let toast: string | null = null
let hasTold = false
// Some browsers call a pen a mouse until it touches.
let isHoverTold = false

export const notePressure = (hasPressure: boolean, isPen = false) => {
  const { hasPressure: had, isPenPlain: wasPlain } = usePenInput.getState()
  const isPenPlain = isPen ? !hasPressure : wasPlain
  if (had !== hasPressure || wasPlain !== isPenPlain) {
    usePenInput.setState({ hasPressure, isPenPlain })
  }
}

// Almost every pen has pressure, so it is not doubted before the first stroke.
const expectPressure = () => {
  if (!usePenInput.getState().isPenPlain) notePressure(true)
}

export const notePen = (time: number) => {
  lastPenTime = time
  if (!usePenInput.getState().hasPen) usePenInput.setState({ hasPen: true })
  expectPressure()
}

// A pen that chooses the tool is known before it comes to the canvas.
export const watchForPen = () => {
  const look = ({ type, pointerType, buttons }: PointerEvent) => {
    const isHovering = type === 'pointermove' && buttons === 0
    if (pointerType === 'pen') {
      isHoverTold ||= isHovering
      expectPressure()
    } else if (pointerType === 'mouse' && isHovering && isHoverTold) {
      notePressure(false)
    }
  }
  const events = ['pointerover', 'pointerdown', 'pointermove'] as const
  events.forEach((name) => window.addEventListener(name, look, true))
  return () =>
    events.forEach((name) => window.removeEventListener(name, look, true))
}

export const drawWithFingers = () => {
  hasTold = false
  isHoverTold = false
  usePenInput.setState({
    hasPen: false,
    hasPressure: false,
    isPenPlain: false,
  })
}

// Also the way out for a pen that is lost or empty.
export const tellOfHeldFinger = (time: number) => {
  if (hasTold && time - lastPenTime < PEN_AWAY_MS) return
  if (toast && toaster.isVisible(toast)) return
  hasTold = true
  toast = toaster.create({
    title: i18n.t('editor.fingersMoveCanvas'),
    type: 'info',
    duration: 6000,
    closable: true,
    action: {
      label: i18n.t('editor.drawWithFingers'),
      onClick: drawWithFingers,
    },
  })
}

const DRAWING_TOOLS = new Set([
  'pen',
  'stroke',
  'brush',
  'shape-rect',
  'shape-ellipse',
  'knife',
])

export const isDrawingTool = (toolId: string) => DRAWING_TOOLS.has(toolId)
