import { useEffect, useMemo } from 'react'
import { activeLayer, getActiveLayerId, type GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { usePartDatasets } from '@/features/editor/leftPanel/hooks/usePartDatasets'
import { useFontHabits } from '@/features/common/unfinished/fontHabits'
import { useUnfinishedStore } from '@/features/common/unfinished/unfinishedStore'
import { frameOf } from '@/features/editor/leftPanel/utils/partGlyphs'
import { getPlacedParts } from '@/features/editor/leftPanel/utils/placedParts'
import type { PartsNeed } from '@/features/editor/windows/partsRules'
import { useEditedGlyphId } from '@/features/editor/windows/useAdjacentGlyphs'
import {
  followPartsNeed,
  leaveEditor,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import {
  findMissingParts,
  keyOfBox,
  listDirectSlots,
  type DirectSlot,
} from '@/lib/components/missingParts'
import { createInkTest } from '@/lib/components/partInk'
import type { PartSlot } from '@/lib/components/radicalForms'
import { masterIdOf } from '@/lib/components/unfinishedLayers'
import { isEmptyGlyphToEdit } from '@/lib/glyph/glyphBlankness'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { useStore } from '@/store'

const NONE: DirectSlot[] = []

const listBoxes = (slots: readonly PartSlot[]) =>
  slots.map(({ form, box }) => `${form}${keyOfBox(box)}`).join()

const isEmptyLayer = (glyph: GlyphData) => {
  if (!isGlyphGeometryLoaded(glyph)) return isEmptyGlyphToEdit(glyph)
  const { paths, componentRefs } = activeLayer(glyph)
  return paths.length === 0 && componentRefs.length === 0
}

// Tells the window which parts the edited character lacks.
export const useMissingParts = () => {
  const datasets = usePartDatasets()
  const projectId = useStore((state) => state.projectId)
  const glyphId = useEditedGlyphId()
  const glyph = useStore((state) =>
    glyphId ? state.fontData?.glyphs[glyphId] : undefined
  )
  const isReadOnly = useStore(
    (state) =>
      state.isDesignspaceScrubbing ||
      isInterpolatedGlyphLocation(
        state.fontData,
        glyph ?? null,
        state.editLocation
      )
  )
  const isFinished = useUnfinishedStore((state) =>
    Boolean(glyphId && state.glyphs[glyphId]?.isFinished)
  )
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm)
  const lineMetricsHorizontalLayout = useStore(
    (state) => state.fontData?.lineMetricsHorizontalLayout
  )

  const character = getGlyphCharacter(glyph ?? null)
  const slots = useMemo(
    () =>
      datasets && character && isCjkCharacter(character)
        ? listDirectSlots(datasets.compositionMap, character)
        : NONE,
    [character, datasets]
  )

  const mayLackParts = slots.length > 0
  const habits = useFontHabits(glyphId, mayLackParts)

  const begun = useUnfinishedStore((state) =>
    glyphId ? state.glyphs[glyphId]?.begun : undefined
  )

  const { need, missing } = useMemo((): {
    need: PartsNeed
    missing: PartSlot[]
  } => {
    if (!glyph) return { need: 'loading', missing: NONE }
    if (!isCjkCharacter(character) || isReadOnly) {
      return { need: 'unknown', missing: NONE }
    }
    if (isEmptyLayer(glyph)) {
      const need = datasets && slots.length === 0 ? 'unknown' : 'missing'
      return { need, missing: slots }
    }
    if (isFinished) return { need: 'complete', missing: NONE }
    if (!datasets || !isGlyphGeometryLoaded(glyph)) {
      return { need: 'loading', missing: NONE }
    }
    const layer = activeLayer(glyph)
    const { paths } = layer
    const placed = getPlacedParts(projectId, glyph.id, layer.id)
    const masterId = masterIdOf(layer)
    const face = habits?.faces.get(masterId) ?? null
    const inks = begun?.[layer.id] ? habits?.inks.get(masterId) : undefined
    const frame = frameOf(
      { unitsPerEm, lineMetricsHorizontalLayout },
      layer.metrics.width
    )
    const found =
      layer.componentRefs.length > 0
        ? null
        : findMissingParts(
            paths,
            slots,
            frame,
            face,
            new Map([...placed].map(([box, { pathIds }]) => [box, pathIds])),
            face && inks && character
              ? createInkTest({ character, paths, frame }, face, inks)
              : undefined
          )
    if (!found) {
      const isMeasuring = mayLackParts && habits === undefined
      return { need: isMeasuring ? 'loading' : 'unknown', missing: NONE }
    }
    return { need: found.length > 0 ? 'missing' : 'complete', missing: found }
  }, [
    begun,
    character,
    datasets,
    glyph,
    habits,
    isFinished,
    isReadOnly,
    lineMetricsHorizontalLayout,
    mayLackParts,
    projectId,
    slots,
    unitsPerEm,
  ])

  // Each master is drawn on its own.
  const key = glyph
    ? `${projectId}/${glyph.id}/${getActiveLayerId(glyph)}`
    : null
  useEffect(() => {
    const before = useWindowStore.getState().missing
    if (listBoxes(before) !== listBoxes(missing)) {
      useWindowStore.setState({ missing })
    }
    followPartsNeed(key, need)
  }, [key, missing, need])
  useEffect(() => leaveEditor, [])
}
