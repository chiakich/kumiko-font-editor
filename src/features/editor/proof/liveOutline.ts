import { useEffect, type RefObject } from 'react'
import type { SceneController } from '@/features/editor/tools'

let source: RefObject<SceneController | null> | null = null

// A drag reaches the store only when it ends.
export const readLiveGlyph = () => {
  const controller = source?.current
  return controller?.isDragging ? (controller.sceneModel.glyph ?? null) : null
}

export const useLiveOutlineSource = (
  controllerRef: RefObject<SceneController | null>
) => {
  useEffect(() => {
    source = controllerRef
    return () => {
      if (source === controllerRef) source = null
    }
  }, [controllerRef])
}
