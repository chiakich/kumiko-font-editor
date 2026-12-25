import { useEffect } from 'react'
import { getActiveLayer, type FontData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { readComparedOutline } from '@/features/editor/compare/shownOutline'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { packPaths } from '@/font/packPaths'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import { readInk } from '@/lib/measure/ink'
import {
  findUsualEnd,
  listStrokeEnds,
  type StrokeEnd,
} from '@/lib/measure/strokeEnds'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { averageWeights, type StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { whenIdle } from '@/lib/whenIdle'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

const SAMPLE_SIZE = 32
const STEP_MS = 8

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

// With all that their components draw, and with changes that are not saved yet.
export const loadShownGlyphs = async (
  projectId: string,
  known: FontData['glyphs'],
  glyphIds: string[]
): Promise<FontData['glyphs']> => {
  // Kept out of the store, where it would count as a change of the font.
  const loaded = await loadProjectGlyphGeometryClosure(projectId, glyphIds)
  return Object.fromEntries(
    [...loaded, ...Object.values(known).filter(isGlyphGeometryLoaded)].map(
      (glyph) => [glyph.id, glyph]
    )
  )
}

const measureFont = async (projectId: string, fontData: FontData) => {
  const { axes, glyphs: known, sources, unitsPerEm = 1000 } = fontData
  const ids = listSample(fontData)
  const glyphs = await loadShownGlyphs(projectId, known, ids)
  const masterIds = Object.keys(sources ?? {})
  const weights = new Map<string, StrokeWeight[]>()
  const ends: StrokeEnd[] = []
  let stepEnd = 0
  for (const glyph of ids.flatMap((id) => glyphs[id] ?? [])) {
    if (listUndrawnShapes(glyph, glyphs).length > 0) continue
    if (performance.now() >= stepEnd) {
      await yieldToPage()
      stepEnd = performance.now() + STEP_MS
    }
    for (const masterId of [null, ...masterIds]) {
      if (!getActiveLayer(glyph, masterId)) continue
      const outline = readComparedOutline({ glyphs, axes, sources }, glyph, {
        editLocation: sources?.[masterId ?? '']?.location ?? {},
        activeMasterId: masterId,
      })
      if (!outline?.paths.length) continue
      const key = keyOfMaster(masterId)
      const weight = measureStemWidths(outline.paths)
      if (weight) weights.set(key, [...(weights.get(key) ?? []), weight])
      // Of all masters together, as a stroke has the same ends in each.
      if (masterId !== null || masterIds.length === 0) {
        const ink = readInk(outline.shapes.map(packPaths))
        ends.push(...listStrokeEnds(ink, unitsPerEm))
      }
    }
  }
  return {
    fontWeights: Object.fromEntries(
      [...weights].map(([key, all]) => [key, averageWeights(all)!])
    ),
    fontEnd: findUsualEnd(ends),
  }
}

let measuring: {
  projectId: string
  measured: ReturnType<typeof measureFont>
} | null = null

export const loadFontWeights = async () => {
  const { projectId, fontData } = useStore.getState()
  const { fontWeights } = useStrokeState.getState()
  if (fontWeights || !projectId || !fontData) return fontWeights ?? {}
  if (measuring?.projectId !== projectId) {
    measuring = { projectId, measured: measureFont(projectId, fontData) }
  }
  const current = measuring
  try {
    const measured = await current.measured
    if (useStore.getState().projectId === projectId) {
      useStrokeState.setState(measured)
    }
    return measured.fontWeights
  } finally {
    if (measuring === current) measuring = null
  }
}

// Measured before the first stroke: one that is drawn right after the tool is
// chosen would not have the ends of the font yet.
export const useFontWeights = (isNeeded: boolean, isNeededSoon: boolean) => {
  const projectId = useStore((state) => state.projectId)
  const masterId = useStore((state) => state.activeMasterId)

  useEffect(() => {
    useStrokeState.setState((state) => ({
      projectId,
      fontWeights: null,
      // Coming back to the same font, it is still known how strokes end.
      ...(state.projectId !== projectId && {
        fontEnd: null,
        next: { ...state.next, cut: null },
      }),
    }))
  }, [projectId])

  useEffect(() => {
    useStrokeState.setState((state) => ({
      next: { ...state.next, weight: null },
      brushed: null,
    }))
  }, [masterId, projectId])

  useEffect(() => {
    if (!projectId) return
    const load = () => void loadFontWeights().catch(console.error)
    if (isNeeded) load()
    else if (isNeededSoon) return whenIdle(load)
  }, [isNeeded, isNeededSoon, projectId])
}
