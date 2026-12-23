import { useEffect, type RefObject } from 'react'
import type { SceneController } from '@/features/editor/tools'
import { useStore } from '@/store'

export const useSelectedGuidelineSync = (
  glyphId: string | null,
  sceneControllerRef: RefObject<SceneController | null>
) => {
  const selected = useStore((state) => state.selectedGuideline)
  useEffect(() => {
    const controller = sceneControllerRef.current
    if (!controller) return
    const isHere = selected?.scope === 'font' || selected?.glyphId === glyphId
    controller.sceneModel.selectedGuideline = isHere ? selected : null
    controller.canvasController.requestUpdate()
  }, [glyphId, sceneControllerRef, selected])
}
