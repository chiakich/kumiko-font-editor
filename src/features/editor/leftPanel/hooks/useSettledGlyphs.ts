import { startTransition, useEffect, useState } from 'react'
import type { GlyphData } from '@/domain'
import { useStore, type GlobalState } from '@/store'

const EMPTY_GLYPH_MAP: Record<string, GlyphData> = {}
const MIN_UPDATE_INTERVAL_MS = 300

const readGlyphs = ({ fontData, selectedGlyphId }: GlobalState) => ({
  glyphMap: fontData?.glyphs ?? EMPTY_GLYPH_MAP,
  selectedGlyphId,
})

// The canvas shows an edit first. What follows here goes through every glyph,
// too much for each step of a held arrow key.
export const useSettledGlyphs = () => {
  const [glyphs, setGlyphs] = useState(() => readGlyphs(useStore.getState()))

  useEffect(() => {
    let shown = glyphs
    let updatedAt = -Infinity
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      clearTimeout(timer)
      timer = undefined
      updatedAt = performance.now()
      shown = readGlyphs(useStore.getState())
      startTransition(() => setGlyphs(shown))
    }
    const check = (state: GlobalState) => {
      const next = readGlyphs(state)
      if (next.selectedGlyphId !== shown.selectedGlyphId) {
        update()
      } else if (next.glyphMap !== shown.glyphMap && timer === undefined) {
        const wait = updatedAt + MIN_UPDATE_INTERVAL_MS - performance.now()
        timer = setTimeout(update, Math.max(0, wait))
      }
    }
    check(useStore.getState())
    const unsubscribe = useStore.subscribe(check)
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
    // Only the first value is needed; later ones come from the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return glyphs
}
