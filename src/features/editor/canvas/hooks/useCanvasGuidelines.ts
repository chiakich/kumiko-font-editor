import { useEffect, type RefObject } from 'react'
import { findNewGuidePlace } from '@/features/editor/canvas/utils/newGuidePlace'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import type { SceneController } from '@/features/editor/tools'
import { useStore } from '@/store'

// Pixels between a new guide and one that is already in the middle.
const NEW_GUIDE_GAP = 24

export const useCanvasGuidelines = ({
  glyphId,
  activeToolId,
  onSelectTool,
  sceneControllerRef,
}: {
  glyphId: string | null
  activeToolId: ToolId
  onSelectTool: (toolId: ToolId) => void
  sceneControllerRef: RefObject<SceneController | null>
}) => {
  const selected = useStore((state) => state.selectedGuideline)
  const request = useStore((state) => state.guidelineRequest)

  useEffect(() => {
    const controller = sceneControllerRef.current
    if (!controller) return
    const isHere = selected?.scope === 'font' || selected?.glyphId === glyphId
    controller.sceneModel.selectedGuideline = isHere ? selected : null
    controller.sceneModel.hoveredGuideline = null
    controller.canvasController.requestUpdate()
  }, [glyphId, sceneControllerRef, selected])

  useEffect(() => {
    const controller = sceneControllerRef.current
    if (!request || !controller) return
    const { addGuideline, requestGuideline } = useStore.getState()
    requestGuideline(null)
    if (request.glyphId !== glyphId) return
    // These tools hide guides.
    if (activeToolId === 'hand' || activeToolId === 'text') {
      onSelectTool('pointer')
    }
    const { x = 0, y = 0 } = controller.sceneModel.glyph ?? {}
    const view = controller.canvasController.getViewBox()
    addGuideline(
      glyphId,
      request.scope,
      findNewGuidePlace({
        ...request,
        view: {
          xMin: view.xMin - x,
          yMin: view.yMin - y,
          xMax: view.xMax - x,
          yMax: view.yMax - y,
        },
        gap: NEW_GUIDE_GAP / controller.canvasController.magnification,
      })
    )
  }, [activeToolId, glyphId, onSelectTool, request, sceneControllerRef])
}
