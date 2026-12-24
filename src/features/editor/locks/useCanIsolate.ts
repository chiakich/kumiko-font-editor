import { useMemo } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import { useLockedPathIds } from '@/features/editor/locks/contourLocks'
import { planIsolation } from '@/features/editor/locks/lockActions'
import { isWholeContour } from '@/lib/components/partResize'
import { isPaperLoaded } from '@/lib/paperRuntime'
import { useStore } from '@/store'

// Only when a whole contour is selected and others could be in the way.
export const useCanIsolate = (glyph: GlyphData | null) => {
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const lockedPathIds = useLockedPathIds(glyph)
  return useMemo(() => {
    // Shapes are told apart with paper.js, which must not break the canvas.
    if (!glyph || selectedNodeIds.length < 2 || !isPaperLoaded()) return false
    const { paths } = activeLayer(glyph)
    const selected = new Set(selectedNodeIds)
    const whole = paths.filter((path) => isWholeContour(path, selected))
    if (whole.length === 0 || whole.length === paths.length) return false
    const touched = [...new Set(selectedNodeIds.map((id) => id.split(':')[0]!))]
    // Read again when the locks change.
    return (
      lockedPathIds.size < paths.length &&
      planIsolation(glyph, touched) !== null
    )
  }, [glyph, lockedPathIds, selectedNodeIds])
}
