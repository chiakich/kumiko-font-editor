import { activeLayer } from '@/domain'
import { keepExisting } from '@/lib/curves/editGlyphCurves'
import { useStore } from '@/store'

const dropVanishedSelection = () => {
  const state = useStore.getState()
  const { fontData, selectedGlyphId, selectedNodeIds, selectedSegment } = state
  const glyph = fontData?.glyphs[selectedGlyphId ?? '']
  const kept = keepExisting(
    { nodeIds: selectedNodeIds, segment: selectedSegment },
    glyph ? activeLayer(glyph).paths : []
  )
  if (kept.nodeIds.length < selectedNodeIds.length) {
    state.setSelectedNodeIds(kept.nodeIds)
  }
  if (kept.segment !== selectedSegment) state.setSelectedSegment(null)
}

export const stepHistory = (step: 'undo' | 'redo') => {
  const { outlinePreview, setOutlinePreview } = useStore.getState()
  if (outlinePreview) {
    setOutlinePreview(null)
    // What is on screen is undone first.
    if (step === 'undo') return
  }
  const glyphIdsOf = () =>
    Object.keys(useStore.getState().fontData?.glyphs ?? {}).join('\0')
  const before = glyphIdsOf()
  useStore.temporal.getState()[step]()
  dropVanishedSelection()
  if (glyphIdsOf() !== before) {
    useStore.getState().refreshFilteredGlyphList()
  }
}
