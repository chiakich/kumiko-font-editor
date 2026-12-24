import { useCallback } from 'react'
import { flushSync } from 'react-dom'
import { startOverviewReturnHeroOverlay } from '@/features/common/viewTransition/overviewReturnHeroOverlayStore'
import { getFreeBox } from '@/features/editor/windows/freeArea'
import { useStore } from '@/store'

const getSourceRect = () => {
  const { top, left, width, height } = getFreeBox()
  const size = Math.min(width, height)
  return {
    height: size,
    width: size,
    x: left + (width - size) / 2,
    y: top + (height - size) / 2,
  }
}

export function useReturnToOverview() {
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const setWorkspaceView = useStore((state) => state.setWorkspaceView)

  return useCallback(() => {
    const transitionGlyphId = selectedGlyphId
    const hasStartViewTransition = 'startViewTransition' in document
    const sourceRect = getSourceRect()

    const armReturnOverlay = () => {
      if (!transitionGlyphId) {
        return
      }

      startOverviewReturnHeroOverlay(transitionGlyphId, sourceRect)
    }

    if (!hasStartViewTransition) {
      flushSync(() => {
        setWorkspaceView('overview')
      })
      window.requestAnimationFrame(() => {
        armReturnOverlay()
      })
      return
    }

    const transition = document.startViewTransition(() => {
      flushSync(() => setWorkspaceView('overview'))
    })

    void transition.ready.then(armReturnOverlay).catch(armReturnOverlay)
  }, [selectedGlyphId, setWorkspaceView])
}
