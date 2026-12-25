import { useEffect, useState } from 'react'
import {
  getActiveLayer,
  type FontData,
  type GlyphData,
  type GlyphLayerData,
  type PathData,
} from '@/domain'
import { readComparedOutline } from '@/features/editor/compare/shownOutline'
import { loadShownGlyphs } from '@/features/editor/strokes/fontWeight'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import { measurePiece } from '@/lib/components/outlinePieces'
import type { StemWidths } from '@/lib/components/partScaling/stems'
import {
  averageSameParts,
  findSamePart,
  listLikelyHolders,
  type SamePart,
} from '@/lib/components/partWeight/samePart'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import {
  getEstimatedCompositionMap,
  getGlyphwikiCompositionMap,
} from '@/lib/glyph/glyphwikiComposition'
import {
  canonicalizeComponent,
  getGlyphwikiVariantMap,
} from '@/lib/glyph/glyphwikiVariants'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

const loadDatasets = async () => {
  const [known, estimated, variants] = await Promise.all([
    getGlyphwikiCompositionMap(),
    getEstimatedCompositionMap(),
    getGlyphwikiVariantMap(),
  ])
  return {
    composition: new Map([...estimated, ...known]),
    toForm: (part: string) => canonicalizeComponent(variants, part),
  }
}

let datasets: ReturnType<typeof loadDatasets> | null = null
const getDatasets = () => {
  datasets ??= loadDatasets().catch((error) => {
    datasets = null
    throw error
  })
  return datasets
}

// On the canvas of GlyphWiki, where 0 is at the top.
const placeOf = (font: FontData, layer: GlyphLayerData, part: PathData[]) => {
  const { xMin, xMax, yMin, yMax } = measurePiece(part)
  const { top, bottom } = getFontVerticalBox(font)
  const width = layer.metrics.width || (font.unitsPerEm ?? 1000)
  const x = (value: number) => (value / width) * 200
  const y = (value: number) => ((top - value) / (top - bottom)) * 200
  return { x1: x(xMin), y1: y(yMax), x2: x(xMax), y2: y(yMin) }
}

const SETTLED_MS = 150

interface Lookup {
  glyph: GlyphData
  layer: GlyphLayerData
  part: PathData[]
}

const readSameParts = async (
  projectId: string,
  { glyph, layer, part }: Lookup,
  isStale: () => boolean
): Promise<StemWidths | null> => {
  const character = getGlyphCharacter(glyph)
  if (!character || layer.braceLocation) return null
  const { composition, toForm } = await getDatasets()
  const font = useStore.getState().fontData
  if (!font || isStale()) return null
  const drawn = new Map(
    Object.values(font.glyphs).flatMap((other) => {
      const own = getGlyphCharacter(other)
      return own && hasDrawableGlyphContent(other)
        ? [[own, other.id] as const]
        : []
    })
  )
  const ids = listLikelyHolders(
    composition,
    toForm,
    character,
    placeOf(font, layer, part),
    (other) => drawn.has(other)
  ).map((other) => drawn.get(other)!)
  if (ids.length === 0) return null
  const glyphs = await loadShownGlyphs(projectId, font.glyphs, ids)
  const masterId = layer.associatedMasterId ?? null
  const place = {
    editLocation: font.sources?.[masterId ?? '']?.location ?? {},
    activeMasterId: masterId,
  }
  const found: SamePart[] = []
  for (const id of ids) {
    const other = glyphs[id]
    // One that was not drawn in this master yet tells nothing about it.
    if (!other || !getActiveLayer(other, masterId)) continue
    if (listUndrawnShapes(other, glyphs).length > 0) continue
    await yieldToPage()
    if (isStale()) return null
    const outline = readComparedOutline({ ...font, glyphs }, other, place)
    const same = outline && findSamePart(part, outline.paths)
    if (same) found.push(same)
  }
  return averageSameParts(found)
}

// How the font draws the selected part in other characters: null where it does
// not, and undefined until that is known.
export const useSamePartWeight = (
  // Stays the same while the part is only moved.
  key: string | null,
  read: () => Lookup | null
): StemWidths | null | undefined => {
  const projectId = useStore((state) => state.projectId)
  const [found, setFound] = useState<{
    key: string
    usual: StemWidths | null
  } | null>(null)

  useEffect(() => {
    if (!projectId || !key) return
    let isStale = false
    const search = async () => {
      const lookup = read()
      const usual = lookup
        ? await readSameParts(projectId, lookup, () => isStale).catch(
            () => null
          )
        : null
      if (!isStale) setFound({ key, usual })
    }
    // Not at every step while a part is resized or its points are dragged.
    const timer = setTimeout(() => void search(), SETTLED_MS)
    return () => {
      isStale = true
      clearTimeout(timer)
    }
  }, [key, projectId, read])

  return found?.key === key ? found?.usual : undefined
}
