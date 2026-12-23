import { original } from 'immer'
import type { StateCreator } from 'zustand'
import {
  generateId,
  getGuidelineDirection,
  type FontSource,
  type GlyphGuideline,
  type GlyphLayerData,
  type GuidelinePlace,
  type GuidelineRef,
  type GuidelineScope,
} from '@/domain'
import { activeLayer, ensureLoadedActiveLayer } from '@/domain/glyphLayer'
import { findSourceIdAtLocation } from '@/font/designspaceLocation'
import { nameFirstMaster } from '@/font/firstMaster'
import { findGuidelineSource } from '@/font/fontGuidelines'
import { saveShowGuidelines } from '@/lib/preferences/appPreferences'
import { markGlyphDirty, markProjectDirty } from '@/store/dirtyState'
import type {
  GlobalState,
  GuidelineChanges,
  GuidelineRequest,
  SelectedGuideline,
} from '@/store/types'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

type GuidelineOwner = Pick<GlyphLayerData, 'id' | 'guidelines'> | FontSource

const findOwner = (
  state: GlobalState,
  glyphId: string,
  scope: GuidelineScope
): GuidelineOwner | null => {
  const { fontData } = state
  const glyph = fontData?.glyphs[glyphId]
  if (!fontData || !glyph?.layers) return null
  return scope === 'glyph'
    ? ensureLoadedActiveLayer(glyph)
    : findGuidelineSource(
        fontData,
        activeLayer(glyph),
        findSourceIdAtLocation(
          fontData,
          state.editLocation,
          state.activeMasterId
        )
      )
}

const findGuideline = (
  state: GlobalState,
  glyphId: string,
  { scope, id, ownerId }: GuidelineRef
) => {
  const owner = findOwner(state, glyphId, scope)
  return owner && (!ownerId || ownerId === owner.id)
    ? owner.guidelines?.find((item) => item.id === id)
    : undefined
}

// Null for none, one of another glyph or master, and a locked one.
const findSelectedMovable = (state: GlobalState, glyphId: string) => {
  const selected = state.selectedGuideline
  if (!selected || (selected.scope === 'glyph' && selected.glyphId !== glyphId))
    return null
  const guide = findGuideline(state, glyphId, selected)
  return guide && !guide.locked ? { ref: selected, guide } : null
}

const selectGuide = (state: GlobalState, guide: SelectedGuideline | null) => {
  state.selectedGuideline = guide && {
    ...guide,
    ownerId: guide.ownerId ?? findOwner(state, guide.glyphId, guide.scope)?.id,
  }
  if (!guide) return
  // Delete has to mean the guide, not nodes selected before it.
  state.selectedNodeIds = []
  state.selectedSegment = null
}

const appendGuideline = (
  state: GlobalState,
  glyphId: string,
  scope: GuidelineScope,
  guide: GlyphGuideline
) => {
  const { fontData } = state
  if (scope === 'font' && fontData && !findOwner(state, glyphId, scope)) {
    Object.assign(
      fontData,
      nameFirstMaster(fontData, Object.values(original(fontData)!.glyphs))
    )
  }
  const owner = findOwner(state, glyphId, scope)
  if (!owner) return
  owner.guidelines = [...(owner.guidelines ?? []), guide]
  selectGuide(state, { glyphId, scope, id: guide.id })
  markDirty(state, glyphId, scope)
}

const removeGuideline = (
  state: GlobalState,
  glyphId: string,
  ref: GuidelineRef
) => {
  const { scope, id } = ref
  const owner = findOwner(state, glyphId, scope)
  const guide = findGuideline(state, glyphId, ref)
  if (!owner || !guide) return null
  owner.guidelines = owner.guidelines!.filter((item) => item.id !== id)
  state.selectedGuideline = null
  markDirty(state, glyphId, scope)
  return guide
}

const markDirty = (
  state: GlobalState,
  glyphId: string,
  scope: GuidelineScope
) =>
  scope === 'font' ? markProjectDirty(state) : markGlyphDirty(state, glyphId)

export const buildGuidelineActions = (set: ImmerSet) => ({
  setShowGuidelines: (isShown: boolean) => {
    saveShowGuidelines(isShown)
    set((state) => {
      state.showGuidelines = isShown
      if (!isShown) state.selectedGuideline = null
    })
  },

  selectGuideline: (guide: SelectedGuideline | null) =>
    set((state) => {
      selectGuide(state, guide)
    }),

  requestGuideline: (request: GuidelineRequest | null) =>
    set((state) => {
      state.guidelineRequest = request
    }),

  addGuideline: (
    glyphId: string,
    scope: GuidelineScope,
    { x, y, angle }: GuidelinePlace
  ) =>
    set((state) => {
      const id = generateId('guide')
      const guide = { id, x, y, angle, locked: false }
      appendGuideline(state, glyphId, scope, guide)
    }),

  updateGuideline: (
    glyphId: string,
    ref: GuidelineRef,
    changes: GuidelineChanges
  ) =>
    set((state) => {
      const guide = findGuideline(state, glyphId, ref)
      const keys = Object.keys(changes) as Array<keyof GuidelineChanges>
      if (!guide || keys.every((key) => guide[key] === changes[key])) return
      Object.assign(guide, changes)
      markDirty(state, glyphId, ref.scope)
    }),

  deleteGuideline: (glyphId: string, guide: GuidelineRef) =>
    set((state) => {
      removeGuideline(state, glyphId, guide)
    }),

  deleteSelectedGuideline: (glyphId: string) => {
    let isDeleted = false
    set((state) => {
      const selected = findSelectedMovable(state, glyphId)
      isDeleted = Boolean(
        selected && removeGuideline(state, glyphId, selected.ref)
      )
    })
    return isDeleted
  },

  nudgeSelectedGuideline: (glyphId: string, dx: number, dy: number) => {
    let isMoved = false
    set((state) => {
      const selected = findSelectedMovable(state, glyphId)
      if (!selected) return
      const { guide, ref } = selected
      const direction = getGuidelineDirection(guide.angle)
      const x = direction === 'horizontal' ? 0 : dx
      const y = direction === 'vertical' ? 0 : dy
      isMoved = x !== 0 || y !== 0
      if (!isMoved) return
      guide.x += x
      guide.y += y
      markDirty(state, glyphId, ref.scope)
    })
    return isMoved
  },

  toggleGuidelineScope: (glyphId: string, ref: GuidelineRef) =>
    set((state) => {
      const guide = removeGuideline(state, glyphId, ref)
      if (!guide) return
      appendGuideline(
        state,
        glyphId,
        ref.scope === 'font' ? 'glyph' : 'font',
        // An identifier is only unique in the file that it came from.
        { ...guide, id: generateId('guide'), identifier: null }
      )
    }),
})
