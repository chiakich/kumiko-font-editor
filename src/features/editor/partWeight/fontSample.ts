import { useEffect } from 'react'
import { create } from 'zustand'
import {
  getActiveLayer,
  type FontData,
  type GlyphData,
  type GlyphLayerData,
} from '@/domain'
import {
  listDrawnGlyphs,
  readComparedOutline,
} from '@/features/editor/compare/shownOutline'
import {
  keyOfMaster,
  listSample,
  loadShownGlyphs,
} from '@/features/editor/strokes/fontWeight'
import {
  sampleWeight,
  type WeightSample,
} from '@/lib/components/partWeight/usualWeight'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

export interface GlyphSample extends WeightSample {
  glyphId: string
}

interface FontSample {
  projectId: string | null
  // Null until it was measured for the first time.
  byMaster: Record<string, GlyphSample[]> | null
}

const NONE: FontSample = { projectId: null, byMaster: null }

export const useFontSample = create<FontSample>(() => NONE)

interface Measured {
  // The glyph and its components as they were then.
  drawn: GlyphData[]
  byMaster: Record<string, GlyphSample>
}

type SampledFont = Pick<FontData, 'glyphs' | 'axes' | 'sources'>

let latest: { projectId: string; font: SampledFont } | null = null
let measured = new Map<string, Measured>()

const measureGlyph = (font: SampledFont, glyph: GlyphData | undefined) => {
  const byMaster: Measured['byMaster'] = {}
  if (!glyph || listUndrawnShapes(glyph, font.glyphs).length > 0) {
    return byMaster
  }
  for (const masterId of [null, ...Object.keys(font.sources ?? {})]) {
    // One that was not drawn in this master yet tells nothing about it.
    if (!getActiveLayer(glyph, masterId)) continue
    const outline = readComparedOutline(font, glyph, {
      editLocation: font.sources?.[masterId ?? '']?.location ?? {},
      activeMasterId: masterId,
    })
    const sample = outline && sampleWeight(outline.paths)
    if (sample) {
      byMaster[keyOfMaster(masterId)] = { ...sample, glyphId: glyph.id }
    }
  }
  return byMaster
}

// Measures only characters that have changed since the last time.
const loadFontSample = async (projectId: string) => {
  const { fontData } = useStore.getState()
  if (!fontData) return
  const { glyphs, axes, sources } = fontData
  const before = latest?.projectId === projectId ? latest.font : null
  const hasSameMasters = before?.sources === sources && before?.axes === axes
  if (hasSameMasters && before?.glyphs === glyphs) return
  if (!hasSameMasters) measured = new Map()
  if (!before) useFontSample.setState({ projectId, byMaster: null })
  const run = { projectId, font: { glyphs, axes, sources } }
  latest = run
  const drawnBy = new Map(
    listSample(fontData).map((id) => [id, listDrawnGlyphs(glyphs, id)])
  )
  const changed = [...drawnBy].filter(([id, drawn]) => {
    const known = measured.get(id)?.drawn
    return (
      known?.length !== drawn.length ||
      drawn.some((glyph, index) => glyph !== known[index])
    )
  })
  try {
    const shown =
      changed.length > 0
        ? await loadShownGlyphs(
            projectId,
            glyphs,
            changed.map(([id]) => id)
          )
        : {}
    for (const [id, drawn] of changed) {
      // Dense characters take a few milliseconds each.
      await yieldToPage()
      if (latest !== run) return
      const byMaster = measureGlyph({ ...run.font, glyphs: shown }, shown[id])
      measured.set(id, { drawn, byMaster })
    }
  } catch (error) {
    if (latest === run) {
      latest = null
      useFontSample.setState(NONE)
    }
    throw error
  }
  if (latest !== run) return
  const byMaster: Record<string, GlyphSample[]> = {}
  for (const id of drawnBy.keys()) {
    for (const [key, one] of Object.entries(measured.get(id)!.byMaster)) {
      ;(byMaster[key] ??= []).push(one)
    }
  }
  measured = new Map([...measured].filter(([id]) => drawnBy.has(id)))
  useFontSample.setState({ byMaster })
}

const EMPTY: GlyphSample[] = []

// How heavy finished characters of the master of a layer are. Null until they
// have been measured.
export const useLayerSample = (
  glyphId: string | null,
  layer: GlyphLayerData | null,
  isNeeded: boolean
): GlyphSample[] | null => {
  const projectId = useStore((state) => state.projectId)
  const sample = useFontSample()

  useEffect(() => {
    if (isNeeded && projectId) loadFontSample(projectId).catch(console.error)
  }, [glyphId, isNeeded, projectId])

  if (!layer || sample.projectId !== projectId || !sample.byMaster) return null
  const { byMaster } = sample
  // A layer between masters has a weight of its own.
  if (layer.braceLocation) return EMPTY
  const key = keyOfMaster(layer.associatedMasterId ?? null)
  const only = Object.keys(byMaster).length === 1 ? byMaster[''] : undefined
  return byMaster[key] ?? only ?? EMPTY
}
