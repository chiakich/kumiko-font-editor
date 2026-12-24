import { useEffect, type RefObject } from 'react'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { updateFontThickness } from '@/features/editor/measure/fontThickness'
import {
  createMeasurementReader,
  findMaster,
} from '@/features/editor/measure/readMeasurement'
import type { SceneController } from '@/features/editor/tools'
import { useStore } from '@/store'

export const useMeasuring = (
  controllerRef: RefObject<SceneController | null>,
  toolId: ToolId
) => {
  useEffect(() => {
    const controller = controllerRef.current
    if (!controller) return
    controller.sceneModel.measure = createMeasurementReader(controller)
    return () => {
      controller.sceneModel.measure = undefined
    }
  }, [controllerRef])

  // The characters may have changed since it was used last.
  useEffect(() => {
    const controller = controllerRef.current
    const shown = controller?.sceneModel.glyph
    if (toolId !== 'ruler' || !shown) return
    const glyph = useStore.getState().fontData?.glyphs[shown.glyphId ?? '']
    const masterId = findMaster(glyph, shown.layerId)
    if (masterId === undefined) return
    updateFontThickness(masterId)
      .then((isNew) => {
        if (isNew) controller?.canvasController.requestUpdate()
      })
      .catch(console.warn)
  }, [controllerRef, toolId])
}
