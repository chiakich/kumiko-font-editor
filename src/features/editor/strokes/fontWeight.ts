import { useEffect } from 'react'
import { activeLayer, getActiveLayer, type FontData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { averageWeights, type StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { useStore } from '@/store'

const SAMPLE_SIZE = 32

export const listSample = (fontData: FontData) => {
  const drawn = Object.values(fontData.glyphs).filter(
    (glyph) =>
      isCjkCharacter(getGlyphUnicodeChar(glyph)) &&
      hasDrawableGlyphContent(glyph)
  )
  const step = Math.max(1, drawn.length / SAMPLE_SIZE)
  return Array.from(
    { length: Math.min(drawn.length, SAMPLE_SIZE) },
    (_, index) => drawn[Math.floor(index * step)]!.id
  )
}

export const keyOfMaster = (masterId: string | null) => masterId ?? ''

export const loadSampledGlyphs = async (
  projectId: string,
  glyphIds: string[]
) => {
  const sampled = new Set(glyphIds)
  // Kept out of the store, where it would count as a change of the font.
  const glyphs = await loadProjectGlyphGeometryClosure(projectId, glyphIds)
  return glyphs.filter(({ id }) => sampled.has(id))
}

// With all that their components draw, and with changes that are not saved yet.
export const loadShownGlyphs = async (
  projectId: string,
  known: FontData['glyphs'],
  glyphIds: string[]
): Promise<FontData['glyphs']> => {
  const loaded = await loadProjectGlyphGeometryClosure(projectId, glyphIds)
  return Object.fromEntries(
    [...loaded, ...Object.values(known).filter(isGlyphGeometryLoaded)].map(
      (glyph) => [glyph.id, glyph]
    )
  )
}

const measureFont = async (projectId: string, fontData: FontData) => {
  const glyphs = await loadSampledGlyphs(projectId, listSample(fontData))
  const measured: Record<string, StrokeWeight> = {}
  for (const masterId of [null, ...Object.keys(fontData.sources ?? {})]) {
    const weight = averageWeights(
      glyphs.flatMap((glyph) => {
        const layer = masterId
          ? getActiveLayer(glyph, masterId)
          : activeLayer(glyph)
        return (layer && measureStemWidths(layer.paths)) ?? []
      })
    )
    if (weight) measured[keyOfMaster(masterId)] = weight
  }
  return measured
}

export const loadFontWeights = async () => {
  const { projectId, fontData } = useStore.getState()
  const { fontWeights } = useStrokeState.getState()
  if (fontWeights || !projectId || !fontData) return fontWeights ?? {}
  const measured = await measureFont(projectId, fontData)
  if (useStore.getState().projectId === projectId) {
    useStrokeState.setState({ fontWeights: measured })
  }
  return measured
}

// Measured when the first stroke is about to be drawn.
export const useFontWeights = (isNeeded: boolean) => {
  const projectId = useStore((state) => state.projectId)
  const masterId = useStore((state) => state.activeMasterId)

  useEffect(() => {
    useStrokeState.setState({ fontWeights: null })
  }, [projectId])

  useEffect(() => {
    useStrokeState.setState((state) => ({
      next: { ...state.next, weight: null },
      brushed: null,
    }))
  }, [masterId, projectId])

  useEffect(() => {
    if (isNeeded && projectId) loadFontWeights().catch(console.error)
  }, [isNeeded, projectId])
}
