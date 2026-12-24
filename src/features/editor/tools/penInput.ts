import { create } from 'zustand'
import { toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'

interface PenInput {
  // Once there is a pen, only it draws and fingers move the canvas.
  hasPen: boolean
  // Whether what drew last could tell how hard it was pressed.
  hasPressure: boolean
}

export const usePenInput = create<PenInput>(() => ({
  hasPen: false,
  hasPressure: false,
}))

// Someone who still writes knows why the finger does not.
const PEN_AWAY_MS = 20_000

let lastPenTime = 0
let toast: string | null = null
let hasTold = false

export const notePen = (time: number) => {
  lastPenTime = time
  if (!usePenInput.getState().hasPen) usePenInput.setState({ hasPen: true })
}

export const notePressure = (hasPressure: boolean) => {
  if (usePenInput.getState().hasPressure !== hasPressure) {
    usePenInput.setState({ hasPressure })
  }
}

export const drawWithFingers = () => {
  hasTold = false
  usePenInput.setState({ hasPen: false, hasPressure: false })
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
