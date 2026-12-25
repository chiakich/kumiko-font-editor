import { create } from 'zustand'
import type { EditorPage } from '@/store'
import {
  CLOSED_PARTS,
  closeParts,
  followParts,
  leaveParts,
  openParts,
  type PartsNeed,
  type PartsWindow,
} from '@/features/editor/windows/partsRules'
import type { PartSlot } from '@/lib/components/radicalForms'
import {
  isRoomyWindow,
  isWideWindow,
} from '@/features/editor/windows/windowSize'

type DetailsTab = 'selection' | 'glyph'
export type GlyphRow = 'checks' | 'guidelines' | 'comments'
export type SelectionRow = 'offset' | 'turn' | 'combine' | 'corners' | 'curves'
// What covers the lower half of a phone, besides the parts.
export type Sheet = 'compare' | DetailsTab

interface WindowState {
  parts: PartsWindow
  missing: readonly PartSlot[]
  tab: DetailsTab
  hasSelection: boolean
  page: EditorPage | null
  openRows: ReadonlyArray<GlyphRow | SelectionRow>
  // Null until it was folded or unfolded by hand.
  isFolded: { roomy: boolean | null; narrow: boolean | null }
  sheet: Sheet | null
  // Counts the characters that were opened, each of which is fitted.
  openings: number
  // The last one was in the line already, so it may be in sight.
  isOpenedInLine: boolean
}

const FOLDED_KEY = 'kumiko.app.detailsFolded.v1'

const readFolded = (): WindowState['isFolded'] => {
  try {
    const { roomy, narrow } = JSON.parse(
      globalThis.localStorage?.getItem(FOLDED_KEY) ?? '{}'
    )
    const pick = (value: unknown) => (typeof value === 'boolean' ? value : null)
    return { roomy: pick(roomy), narrow: pick(narrow) }
  } catch {
    return { roomy: null, narrow: null }
  }
}

export const useWindowStore = create<WindowState>(() => ({
  parts: CLOSED_PARTS,
  missing: [],
  tab: 'glyph',
  hasSelection: false,
  page: null,
  openRows: [],
  isFolded: readFolded(),
  sheet: null,
  openings: 0,
  isOpenedInLine: false,
}))

const { getState, setState } = useWindowStore

export const announceOpening = (isOpenedInLine = false) =>
  setState({ openings: getState().openings + 1, isOpenedInLine })

export const isDetailsFolded = (
  { isFolded }: Pick<WindowState, 'isFolded'>,
  isRoomy: boolean
) => (isRoomy ? isFolded.roomy : isFolded.narrow) ?? !isRoomy

export const foldDetails = (value: boolean) => {
  const isFolded = {
    ...getState().isFolded,
    [isRoomyWindow() ? 'roomy' : 'narrow']: value,
  }
  setState({ isFolded })
  try {
    globalThis.localStorage?.setItem(FOLDED_KEY, JSON.stringify(isFolded))
  } catch {
    // It still holds until the page is closed.
  }
}

export const followPartsNeed = (glyphId: string | null, need: PartsNeed) => {
  const parts = followParts(getState().parts, glyphId, need)
  if (parts !== getState().parts) setState({ parts })
}

export const leaveEditor = () =>
  setState({
    parts: leaveParts(getState().parts),
    missing: [],
    page: null,
    sheet: null,
  })

const showParts = () =>
  setState({ parts: openParts(getState().parts), sheet: null })

export const hideParts = () => {
  if (getState().parts.isOpen) {
    setState({ parts: closeParts(getState().parts) })
  }
}

export const toggleParts = () =>
  getState().parts.isOpen ? hideParts() : showParts()

// A tab chosen by hand stays until there is a selection, or none any more.
export const followSelection = (hasSelection: boolean) => {
  if (hasSelection !== getState().hasSelection) {
    setState({ hasSelection, tab: hasSelection ? 'selection' : 'glyph' })
  }
}

// Nobody closed the parts, so they may come up again.
const makeRoom = () => {
  const { parts } = getState()
  if (parts.isOpen) {
    setState({ parts: { ...parts, isOpen: false, isByHand: false } })
  }
}

export const showSheet = (sheet: Sheet) => {
  makeRoom()
  setState({ sheet })
}

// Shows what is on the canvas, which a sheet covers in part.
export const leaveSheets = () => {
  if (isWideWindow()) return
  makeRoom()
  if (getState().sheet) setState({ sheet: null })
}

export const showDetails = (tab: DetailsTab) => {
  setState({ tab })
  if (!isWideWindow()) showSheet(tab)
  else if (isDetailsFolded(getState(), isRoomyWindow())) foldDetails(false)
}

export const showPage = (page: EditorPage | null) => setState({ page })

export const toggleRow = (
  row: GlyphRow | SelectionRow,
  isOpen = !getState().openRows.includes(row)
) => {
  const others = getState().openRows.filter((other) => other !== row)
  setState({ openRows: isOpen ? [...others, row] : others })
}
