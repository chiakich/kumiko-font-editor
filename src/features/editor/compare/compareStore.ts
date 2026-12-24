import { create } from 'zustand'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { useStore } from '@/store'

// What the parts window offers for the glyph that is edited.
interface Offered {
  glyphId: string
  component: string | null
  previewId: string | null
  glyphIds: string[]
}

export interface CompareState {
  projectId: string | null
  isOpen: boolean
  // Kept when closed, to look at the drawing with and without it.
  glyphId: string | null
  align: 'whole' | 'part'
  // Counts up to measure again where the part is.
  alignCount: number
  offered: Offered | null
}

export const useCompareStore = create<CompareState>(() => ({
  projectId: null,
  isOpen: false,
  glyphId: null,
  align: 'whole',
  alignCount: 0,
  offered: null,
}))

const { getState, setState } = useCompareStore

const hasSameIds = (left: string[], right: string[]) =>
  left.length === right.length && left.every((id, index) => id === right[index])

export const isComparedBehind = (
  { isOpen, glyphId }: CompareState,
  editedGlyphId: string | null
) => isOpen && glyphId !== null && glyphId !== editedGlyphId

export const offerCharacters = (offered: Offered) => {
  const last = getState().offered
  if (
    last?.glyphId !== offered.glyphId ||
    last.component !== offered.component ||
    last.previewId !== offered.previewId ||
    !hasSameIds(last.glyphIds, offered.glyphIds)
  ) {
    setState({ offered })
  }
}

export const canStep = (
  { offered, glyphId }: CompareState,
  editedGlyphId: string | null
) =>
  offered?.glyphId === editedGlyphId &&
  Boolean(offered?.glyphIds.some((id) => id !== glyphId))

const getEditedId = () => {
  const { editorGlyphIds, editorActiveGlyphIndex, selectedGlyphId } =
    useStore.getState()
  return editorGlyphIds[editorActiveGlyphIndex] ?? selectedGlyphId
}

const canCompare = (glyphId: string | null) =>
  glyphId !== null &&
  glyphId !== getEditedId() &&
  Boolean(useStore.getState().fontData?.glyphs[glyphId])

const listOffered = () => {
  const { offered } = getState()
  const { fontData } = useStore.getState()
  const editedId = getEditedId()
  return offered && offered.glyphId === editedId
    ? offered.glyphIds.filter((id) => {
        const glyph = fontData?.glyphs[id]
        return id !== editedId && glyph && hasDrawableGlyphContent(glyph)
      })
    : []
}

export const compareWith = (glyphId: string) =>
  setState({
    projectId: useStore.getState().projectId,
    isOpen: true,
    glyphId,
  })

export const openComparison = () => {
  const { glyphId, offered } = getState()
  const ids = listOffered()
  const id =
    // It may have been typed, and not be offered.
    (canCompare(glyphId) && glyphId) ||
    ids.find((offeredId) => offeredId === offered?.previewId) ||
    ids[0] ||
    null
  setState({
    projectId: useStore.getState().projectId,
    isOpen: true,
    glyphId: id,
  })
}

export const closeComparison = () => setState({ isOpen: false })

export const leaveDeleted = () => setState({ isOpen: false, glyphId: null })

export const stepComparison = (step: 1 | -1) => {
  const { isOpen, glyphId } = getState()
  if (!isOpen) {
    openComparison()
    return
  }
  const ids = listOffered()
  if (ids.length === 0) return
  const index = glyphId ? ids.indexOf(glyphId) : -1
  const next =
    index < 0 ? (step > 0 ? 0 : -1) : (index + step + ids.length) % ids.length
  setState({ glyphId: ids.at(next)! })
}

// Another character was picked on the left while this was closed.
export const forgetCompared = () => {
  if (!getState().isOpen) setState({ glyphId: null })
}

export const alignComparison = (align: CompareState['align']) =>
  setState({ align, alignCount: getState().alignCount + 1 })

export const leaveOtherProject = (projectId: string | null) => {
  if (getState().projectId !== projectId) {
    setState({ projectId, isOpen: false, glyphId: null })
  }
}
