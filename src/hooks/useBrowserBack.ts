import { useEffect } from 'react'
import { useStore, type GlobalState, type WorkspaceView } from '@/store'

type InnerView = Exclude<WorkspaceView, 'overview'>

const getInnerView = ({
  fontData,
  workspaceView,
}: Pick<GlobalState, 'fontData' | 'workspaceView'>): InnerView | null =>
  fontData && workspaceView !== 'overview' ? workspaceView : null

const readEntry = (state: unknown): InnerView | null =>
  (state as { kumikoView?: InnerView } | null)?.kumikoView ?? null

// The canvas goes by the line and the panels by the selection, which the
// overview changes by itself.
const selectShownGlyph = () => {
  const state = useStore.getState()
  const { editorActiveGlyphIndex: index, editorGlyphIds, fontData } = state
  if (!fontData?.glyphs[editorGlyphIds[index] ?? '']) return false
  state.setEditorActiveGlyphIndex(index)
  return true
}

// The browser goes back from the editor to the overview, as the button does.
export const followBrowserBack = () => {
  const handlePopState = (event: PopStateEvent) => {
    const entry = readEntry(event.state)
    const state = useStore.getState()
    if (!state.fontData || entry === getInnerView(state)) return
    if (entry === 'editor' && !selectShownGlyph()) {
      window.history.back()
      return
    }
    state.setWorkspaceView(entry ?? 'overview')
  }

  const unsubscribe = useStore.subscribe((state, previous) => {
    const [view, before] = [getInnerView(state), getInnerView(previous)]
    if (view === before || view === readEntry(window.history.state)) return
    if (!view) {
      if (readEntry(window.history.state)) window.history.back()
    } else if (readEntry(window.history.state)) {
      window.history.replaceState({ kumikoView: view }, '')
    } else {
      window.history.pushState({ kumikoView: view }, '')
    }
  })
  window.addEventListener('popstate', handlePopState)
  // A page loaded again starts outside, with the entry of the editor left over.
  if (readEntry(window.history.state) && !getInnerView(useStore.getState())) {
    window.history.back()
  }

  return () => {
    unsubscribe()
    window.removeEventListener('popstate', handlePopState)
  }
}

export const useBrowserBack = () => useEffect(followBrowserBack, [])
