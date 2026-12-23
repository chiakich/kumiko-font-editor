import { useStore } from '@/store'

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
  if (glyphIdsOf() !== before) {
    useStore.getState().refreshFilteredGlyphList()
  }
}
