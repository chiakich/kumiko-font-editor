import { useEffect, useState } from 'react'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  sampleCorners,
  summarizeCorners,
  type CornerMeasure,
  type CornerSample,
} from '@/lib/corners/measureCorners'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { mayMissShapes } from '@/lib/glyph/undrawnShapes'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

// By master.
export type FontCorners = ReadonlyMap<string, CornerMeasure>

const SAMPLE_SIZE = 60
const FEWEST_HAN = 20
// Fewer corners than this say nothing about a font.
const FEWEST_CORNERS = 16
const SLICE_MS = 12

const NOTHING: FontCorners = new Map()

export const masterKeyOf = ({ associatedMasterId, id }: GlyphLayerData) =>
  associatedMasterId ?? id

export const measureOf = (corners: FontCorners, layer: GlyphLayerData) =>
  corners.get(masterKeyOf(layer)) ?? null

// Spread over the font, as neighbors often share the same parts.
export const pickSample = (
  glyphs: Record<string, GlyphData>,
  leaveOutId: string | null
) => {
  const drawn = Object.values(glyphs).filter(
    (glyph) => glyph.id !== leaveOutId && hasDrawableGlyphContent(glyph)
  )
  const han = drawn.filter((glyph) =>
    /\p{Script=Han}/u.test(getGlyphUnicodeChar(glyph) ?? '')
  )
  const from = han.length >= FEWEST_HAN ? han : drawn
  const step = Math.max(1, from.length / SAMPLE_SIZE)
  return Array.from(
    { length: Math.min(SAMPLE_SIZE, from.length) },
    (_, index) => from[Math.floor(index * step)]!
  )
}

const countCorners = (sample: CornerSample) =>
  sample.sharpOuter +
  sample.sharpInner +
  sample.outer.length +
  sample.inner.length +
  sample.halfCircles.length

const measure = async (projectId: string): Promise<FontCorners> => {
  await yieldToPage()
  const { fontData, selectedGlyphId } = useStore.getState()
  if (!fontData) return NOTHING
  const picked = pickSample(fontData.glyphs, selectedGlyphId)
  const missing = picked.filter((glyph) => !isGlyphGeometryLoaded(glyph))
  const loaded = new Map(
    (missing.length > 0
      ? await loadProjectGlyphGeometryClosure(
          projectId,
          missing.map(({ id }) => id)
        )
      : []
    ).map((glyph) => [glyph.id, glyph])
  )
  const samples = new Map<string, CornerSample[]>()
  let since = performance.now()
  for (const glyph of picked) {
    const { layers } = loaded.get(glyph.id) ?? glyph
    for (const layer of Object.values(layers ?? {})) {
      if ((layer.type ?? 'master') !== 'master' || mayMissShapes(layer)) {
        continue
      }
      const key = masterKeyOf(layer)
      samples.set(key, [
        ...(samples.get(key) ?? []),
        sampleCorners(layer.paths, fontData.unitsPerEm ?? 1000),
      ])
    }
    if (performance.now() - since > SLICE_MS) {
      await yieldToPage()
      since = performance.now()
    }
  }
  return new Map(
    [...samples].flatMap(([key, list]) =>
      list.reduce((sum, sample) => sum + countCorners(sample), 0) >=
      FEWEST_CORNERS
        ? [[key, summarizeCorners(list)] as const]
        : []
    )
  )
}

// Of the font as it was opened: what is drawn since then follows it anyway.
let known: { key: string; corners: Promise<FontCorners> } | null = null

const readFontCorners = (projectId: string, loadCount: number) => {
  const key = `${projectId}:${loadCount}`
  if (known?.key !== key) {
    const corners = measure(projectId).catch((error) => {
      console.warn('Measuring the corners of the font failed.', error)
      known = null
      return NOTHING
    })
    known = { key, corners }
  }
  return known.corners
}

export const useFontCorners = (): FontCorners | null => {
  const projectId = useStore((state) => state.projectId)
  const loadCount = useStore((state) => state.projectLoadCount)
  const [result, setResult] = useState<{
    key: string
    corners: FontCorners
  } | null>(null)
  const key = `${projectId}:${loadCount}`

  useEffect(() => {
    if (!projectId) return
    let isCurrent = true
    void readFontCorners(projectId, loadCount).then((corners) => {
      if (isCurrent) setResult({ key: `${projectId}:${loadCount}`, corners })
    })
    return () => {
      isCurrent = false
    }
  }, [projectId, loadCount])

  return result?.key === key ? result.corners : null
}
