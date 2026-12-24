import { useEffect } from 'react'
import { create } from 'zustand'
import { getActiveLayer, type GlyphLayerData } from '@/domain'
import {
  keyOfMaster,
  listSample,
  loadSampledGlyphs,
} from '@/features/editor/strokes/fontWeight'
import {
  sampleWeight,
  type WeightSample,
} from '@/lib/components/partWeight/usualWeight'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

export interface GlyphSample extends WeightSample {
  glyphId: string
}

interface FontSample {
  projectId: string | null
  // Changes with a new master, and as a font that is just begun grows.
  extent: string
  byMaster: Record<string, GlyphSample[]> | null
}

const NONE: FontSample = { projectId: null, extent: '', byMaster: null }

export const useFontSample = create<FontSample>(() => NONE)

const loadFontSample = async (projectId: string) => {
  const { fontData } = useStore.getState()
  if (!fontData) return
  const glyphIds = listSample(fontData)
  const masterIds = [null, ...Object.keys(fontData.sources ?? {})]
  const extent = [glyphIds.length, ...masterIds].join()
  const known = useFontSample.getState()
  const isCurrent = known.projectId === projectId
  if (isCurrent && known.extent === extent) return
  const byMasterNow = isCurrent ? known.byMaster : null
  useFontSample.setState({ projectId, extent, byMaster: byMasterNow })
  const isLatest = () => {
    const state = useFontSample.getState()
    return state.projectId === projectId && state.extent === extent
  }
  const byMaster: Record<string, GlyphSample[]> = {}
  try {
    for (const glyph of await loadSampledGlyphs(projectId, glyphIds)) {
      for (const masterId of masterIds) {
        const layer = getActiveLayer(glyph, masterId)
        const sample = layer && sampleWeight(layer.paths)
        if (!sample) continue
        const list = (byMaster[keyOfMaster(masterId)] ??= [])
        list.push({ ...sample, glyphId: glyph.id })
      }
      // Dense characters take a few milliseconds each.
      await yieldToPage()
    }
  } catch (error) {
    if (isLatest()) useFontSample.setState(NONE)
    throw error
  }
  if (isLatest()) useFontSample.setState({ byMaster })
}

const EMPTY: GlyphSample[] = []

// How heavy finished characters of the master of a layer are. Null until they
// have been measured.
export const useLayerSample = (
  layer: GlyphLayerData | null,
  isNeeded: boolean
): GlyphSample[] | null => {
  const projectId = useStore((state) => state.projectId)
  const sample = useFontSample()

  useEffect(() => {
    if (isNeeded && projectId) loadFontSample(projectId).catch(console.error)
  }, [isNeeded, projectId])

  if (!layer || sample.projectId !== projectId || !sample.byMaster) return null
  const { byMaster } = sample
  // A layer between masters has a weight of its own.
  if (layer.braceLocation) return EMPTY
  const key = keyOfMaster(layer.associatedMasterId ?? null)
  const only = Object.keys(byMaster).length === 1 ? byMaster[''] : undefined
  return byMaster[key] ?? only ?? EMPTY
}
