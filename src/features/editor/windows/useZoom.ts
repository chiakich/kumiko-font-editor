import type { RefObject } from 'react'
import { getInsets } from '@/features/editor/windows/freeArea'
import { useStableCallback } from '@/hooks/useStableCallback'
import type { CanvasController } from '@/sceneView'

const STEP = 1.25

// Zooms in the middle of what the windows leave free.
export const useZoom = (controllerRef: RefObject<CanvasController | null>) =>
  useStableCallback((direction: 1 | -1) => {
    const controller = controllerRef.current
    if (!controller) return
    const size = {
      width: controller.canvasWidth,
      height: controller.canvasHeight,
    }
    const { top, right, bottom, left } = getInsets(size)
    controller.zoomTo(controller.viewport.zoom * STEP ** direction, {
      x: (left + size.width - right) / 2,
      y: (top + size.height - bottom) / 2,
    })
  })
