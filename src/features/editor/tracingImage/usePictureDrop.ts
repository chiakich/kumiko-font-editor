import { useEffect, useState } from 'react'
import {
  pickTracingImage,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'

const hasFiles = (event: DragEvent) =>
  event.dataTransfer?.types.includes('Files') ?? false

const isBehindOtherDialog = () =>
  !useTracingImageStore.getState().picking &&
  document.querySelector(
    '[role="dialog"][data-scope="dialog"][data-state="open"]'
  ) !== null

// Listens on the window: a file dropped beside the canvas would otherwise
// replace the editor in the tab.
export const usePictureDrop = (isEnabled: boolean) => {
  const [isDropping, setIsDropping] = useState(false)
  useEffect(() => {
    const handleDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setIsDropping(isEnabled && !isBehindOtherDialog())
    }
    const handleDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setIsDropping(false)
    }
    const handleDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setIsDropping(false)
      const files = [...(event.dataTransfer?.files ?? [])]
      const file =
        files.find(({ type }) => type.startsWith('image/')) ?? files[0]
      if (file && isEnabled && !isBehindOtherDialog()) pickTracingImage(file)
    }
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('drop', handleDrop)
    return () => {
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('drop', handleDrop)
    }
  }, [isEnabled])
  return isDropping
}
