import { useEffect, useState } from 'react'
import { activeLayer, type FontData, type GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getActiveLayer } from '@/domain/glyphLayer'
import {
  listDrawnCharacters,
  loadDrawnCharacters,
} from '@/features/common/drawnCharacters'
import { rememberPlacedWhole } from '@/features/editor/leftPanel/utils/placedParts'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import {
  listMastersTogether,
  listOtherMasters,
  listSourcesTogether,
} from '@/font/fittingLayers'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import type {
  WholeCharacter,
  WholeMaster,
} from '@/lib/components/wholeCharacter'
import { requestWhole } from '@/lib/components/wholeCharacterClient'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useStore } from '@/store'

// The parts are shown after this, with the whole character one press away.
const PATIENCE_MS = 1200

const isEmpty = ({ paths, componentRefs }: ReturnType<typeof activeLayer>) =>
  paths.length === 0 && componentRefs.length === 0

// The open layer first, then those that the character is drawn for as well.
const listMasters = (
  fontData: FontData,
  glyph: GlyphData
): WholeMaster[] | null => {
  const layer = activeLayer(glyph)
  if ((layer.type ?? 'master') !== 'master') return null
  const open = {
    id: layer.associatedMasterId ?? layer.id,
    advanceWidth: layer.metrics.width || (fontData.unitsPerEm ?? 1000),
    drawn: layer.paths,
  }
  // What is made of components cannot be matched.
  const together = listMastersTogether(fontData, glyph, layer)
  if (together.some(({ componentRefs }) => componentRefs.length > 0)) {
    return null
  }
  const drawn = listOtherMasters(fontData, glyph, layer)
  const drawnMasters = drawn.map(({ id, metrics, paths }) => ({
    id,
    advanceWidth: metrics.width,
    drawn: paths,
  }))
  const empty = getKeepsMastersAlike()
    ? listSourcesTogether(fontData, open.id).flatMap(({ id }) => {
        const other = getActiveLayer(glyph, id)
        return other && !isEmpty(other)
          ? []
          : [
              {
                id,
                advanceWidth: other?.metrics.width || open.advanceWidth,
                drawn: [],
              },
            ]
      })
    : []
  return [open, ...drawnMasters, ...empty]
}

const findWhole = async (glyph: GlyphData, signal: AbortSignal) => {
  const { fontData } = useStore.getState()
  const character = getGlyphCharacter(glyph)
  const masters = fontData && listMasters(fontData, glyph)
  if (!fontData || !character || !masters) return null
  return requestWhole({
    character,
    masters,
    verticalBox: getFontVerticalBox(fontData),
    drawnCharacters: listDrawnCharacters(fontData),
    loadCharacters: (characters) =>
      loadDrawnCharacters(
        masters.map(({ id }) => ({ fontData, activeMasterId: id })),
        characters
      ),
    signal,
  })
}

// An undo brings back the same layers in another glyph object.
const hasSameLayers = (glyph: GlyphData, other: GlyphData | undefined) => {
  const describe = ({ activeLayerId, layers }: GlyphData) => [
    activeLayerId,
    ...Object.values(layers ?? {}).flatMap((layer) => [
      layer.id,
      layer.metrics.width,
      isEmpty(layer) || layer.paths,
    ]),
  ]
  const values = other && describe(other)
  const wanted = describe(glyph)
  return (
    wanted.length === values?.length &&
    wanted.every((value, index) => value === values[index])
  )
}

interface Found {
  glyph: GlyphData
  whole: WholeCharacter | null
  isSearching: boolean
  // The parts were shown already.
  isLate: boolean
}

const useWholeOf = (glyph: GlyphData | null) => {
  const [found, setFound] = useState<Found | null>(null)
  const isOfGlyph = glyph !== null && hasSameLayers(glyph, found?.glyph)
  const isKnown = isOfGlyph && !found?.isSearching
  const search = useStableCallback((signal: AbortSignal) => {
    if (!glyph || isKnown) return
    const show = (whole: WholeCharacter | null, isSearching = false) => {
      if (signal.aborted) return
      setFound((before) => ({
        glyph,
        whole,
        isSearching,
        isLate: isSearching || Boolean(before?.isSearching),
      }))
    }
    const timer = setTimeout(() => show(null, true), PATIENCE_MS)
    signal.addEventListener('abort', () => clearTimeout(timer))
    const settle = (whole: WholeCharacter | null) => {
      clearTimeout(timer)
      show(whole)
    }
    void findWhole(glyph, signal).then(settle, () => settle(null))
  })
  useEffect(() => {
    const controller = new AbortController()
    search(controller.signal)
    return () => controller.abort()
  }, [glyph, search])

  return isOfGlyph ? found : null
}

// The empty character put together from parts of the font.
export const useWholeCharacter = (
  glyphId: string | null,
  isWanted: boolean
) => {
  const projectId = useStore((state) => state.projectId)
  const empty = useStore((state) => {
    const glyph = state.fontData?.glyphs[glyphId ?? '']
    return isWanted &&
      glyph &&
      isGlyphGeometryLoaded(glyph) &&
      isEmpty(activeLayer(glyph)) &&
      !state.isDesignspaceScrubbing &&
      !isInterpolatedGlyphLocation(state.fontData, glyph, state.editLocation)
      ? glyph
      : null
  })
  const putWhole = useStore((state) => state.putWhole)
  const setPreview = useStore((state) => state.setPartReplacementPreview)

  const found = useWholeOf(empty)
  const whole = (empty && found?.whole) ?? null
  const [choice, setChoice] = useState<boolean | null>(null)
  const isTaken = whole !== null && (choice ?? !found?.isLate)

  useEffect(() => {
    if (!whole || !isTaken) return
    setPreview({
      added: whole.layers[0]!.parts.flatMap(({ paths }) => paths),
      removed: [],
      isWhole: true,
      isSuggested: choice === null,
    })
    return () => setPreview(null)
  }, [choice, isTaken, setPreview, whole])

  return {
    isSearching: empty !== null && found === null,
    whole,
    // Instead of the parts one by one.
    isTaken,
    take: setChoice,
    putIn: () => {
      const [open, ...others] = whole?.layers ?? []
      if (!empty || !open) return
      const layerId = activeLayer(empty).id
      putWhole(
        empty.id,
        layerId,
        {
          width: open.advanceWidth,
          parts: open.parts.map(({ paths }) => paths),
        },
        others.map(({ masterId, advanceWidth, parts }) => ({
          masterId,
          width: advanceWidth,
          paths: parts.flatMap(({ paths }) => paths),
        })),
        (pathIds) =>
          rememberPlacedWhole(
            [projectId, empty.id, layerId],
            open.parts,
            pathIds
          )
      )
    },
  }
}
