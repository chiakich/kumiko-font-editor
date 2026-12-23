import { useEffect, type RefObject } from 'react'
import type { SceneController } from '@/features/editor/tools'

const LONG_PRESS_MS = 600
const SLOP = 6

// Opens the context menu, for which only some phones have an event of their own.
export const useCanvasLongPress = ({
  canvasRef,
  isEnabled,
  sceneControllerRef,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>
  isEnabled: boolean
  sceneControllerRef: RefObject<SceneController | null>
}) => {
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !isEnabled) return
    const touches = new Set<number>()
    let timer: number | undefined
    let start = { x: 0, y: 0 }
    let isOpened = false

    const stop = () => window.clearTimeout(timer)
    const handleDown = (event: PointerEvent) => {
      stop()
      if (event.pointerType !== 'touch') return
      touches.add(event.pointerId)
      if (touches.size > 1) return
      const { clientX, clientY } = event
      start = { x: clientX, y: clientY }
      timer = window.setTimeout(() => {
        canvas.dispatchEvent(
          new MouseEvent('contextmenu', { cancelable: true, clientX, clientY })
        )
      }, LONG_PRESS_MS)
    }
    const handleMove = (event: PointerEvent) => {
      const { clientX, clientY } = event
      if (Math.hypot(clientX - start.x, clientY - start.y) > SLOP) stop()
    }
    const handleUp = (event: PointerEvent) => {
      stop()
      touches.delete(event.pointerId)
    }
    const handleMenu = () => {
      stop()
      if (touches.size === 0) return
      isOpened = true
      sceneControllerRef.current?.endPress()
    }
    // Lifting the finger would close the menu again, or use what is under it.
    const handleClick = (event: MouseEvent) => {
      if (isOpened) {
        event.preventDefault()
        event.stopPropagation()
      }
      isOpened = false
    }
    // Not every browser sends that click, and the next press is a new one.
    const handleNextPress = (event: PointerEvent) => {
      if (event.isPrimary) isOpened = false
    }

    canvas.addEventListener('pointerdown', handleDown)
    canvas.addEventListener('pointermove', handleMove)
    canvas.addEventListener('pointerup', handleUp)
    canvas.addEventListener('pointercancel', handleUp)
    canvas.addEventListener('contextmenu', handleMenu)
    window.addEventListener('pointerdown', handleNextPress, true)
    window.addEventListener('click', handleClick, true)
    return () => {
      stop()
      canvas.removeEventListener('pointerdown', handleDown)
      canvas.removeEventListener('pointermove', handleMove)
      canvas.removeEventListener('pointerup', handleUp)
      canvas.removeEventListener('pointercancel', handleUp)
      canvas.removeEventListener('contextmenu', handleMenu)
      window.removeEventListener('pointerdown', handleNextPress, true)
      window.removeEventListener('click', handleClick, true)
    }
  }, [canvasRef, isEnabled, sceneControllerRef])
}
