import { useEffect, useMemo, useState } from 'react'
import {
  shapeTextWithHarfBuzz,
  type GlyphSelector,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import type { FontData, KerningPair } from '@/domain'
import { getMasterKerningPairs } from '@/lib/kerning/resolveKerning'
import { useStore } from '@/store'
import { getShapingPreviewFontBuffer } from '@/features/common/openTypeFeatures/utils/shapingPreviewFont'
import {
  buildDisabledFeatureList,
  listPreviewFeatureToggles,
} from '@/features/common/openTypeFeatures/utils/shapingPreviewModel'
import { buildFeatureSample } from '@/features/common/openTypeFeatures/utils/featureSpecimen'
import {
  buildPlaceholderText,
  parsePreviewSegments,
} from '@/features/common/openTypeFeatures/utils/shapingPreviewTokens'
import { hasSameShape } from '@/features/common/openTypeFeatures/utils/shapedRun'
import { findShapingLanguage } from '@/features/common/openTypeFeatures/utils/shapingLanguage'
import type { ShapingPreviewRun } from '@/features/common/openTypeFeatures/hooks/useShapingPreview'

// The first kerning pair whose two sides are characters.
const sampleProjectKerningPair = (
  fontData: FontData,
  kerningPairs: KerningPair[]
): string => {
  const groupByKey = new Map(
    (fontData.kerningGroups ?? []).flatMap((group) => [
      [group.id, group.glyphs] as const,
      [group.name, group.glyphs] as const,
      [`@${group.name}`, group.glyphs] as const,
    ])
  )
  const resolve = (selector: GlyphSelector) =>
    (selector.kind === 'glyph'
      ? [selector.glyph]
      : (groupByKey.get(selector.classId) ?? [])
    )
      .map((id) =>
        Number.parseInt(fontData.glyphs[id]?.unicodes?.[0] ?? '', 16)
      )
      .find(Number.isFinite)
  for (const pair of kerningPairs) {
    const left = resolve(pair.left)
    const right = resolve(pair.right)
    if (left !== undefined && right !== undefined && pair.value !== 0) {
      return String.fromCodePoint(left, right)
    }
  }
  return ''
}

export interface FeatureSpecimen {
  before: ShapingPreviewRun
  after: ShapingPreviewRun
  // Whether the feature visibly changed the sample.
  changed: boolean
}

// One before→after sample per feature tag, shaped with only that feature
// enabled so each row demonstrates exactly its own work. Samples are glyph
// tokens (not text), so unencoded glyphs demonstrate fine.
export const useFeatureSpecimens = (input: {
  fontData: FontData | null
  openTypeFeatures: OpenTypeFeaturesState | undefined
  enabled: boolean
}) => {
  const { fontData, openTypeFeatures, enabled } = input
  const activeMasterId = useStore((state) => state.activeMasterId)
  const [result, setResult] = useState<{
    state: OpenTypeFeaturesState | undefined
    masterId: string | null
    byTag: Map<string, FeatureSpecimen>
    error: string | null
  } | null>(null)

  const samples = useMemo(() => {
    if (!openTypeFeatures) {
      return []
    }
    const kerningPairs = getMasterKerningPairs(fontData ?? {}, activeMasterId)
    return listPreviewFeatureToggles(
      openTypeFeatures,
      'ltr',
      kerningPairs.length > 0 ? ['kern'] : []
    ).map((toggle) => {
      const sample = fontData
        ? buildFeatureSample(fontData, openTypeFeatures, toggle.tag)
        : { text: '', language: null }
      return {
        tag: toggle.tag,
        text:
          sample.text ||
          (toggle.tag === 'kern' && fontData
            ? sampleProjectKerningPair(fontData, kerningPairs)
            : ''),
        language: findShapingLanguage(openTypeFeatures, sample.language),
      }
    })
  }, [activeMasterId, openTypeFeatures, fontData])

  useEffect(() => {
    if (!enabled || !fontData || !openTypeFeatures) {
      return
    }
    let cancelled = false
    const run = async () => {
      try {
        const buffer = await getShapingPreviewFontBuffer(
          fontData,
          openTypeFeatures,
          activeMasterId
        )
        const allOff = buildDisabledFeatureList(
          listPreviewFeatureToggles(openTypeFeatures)
        )
        const byTag = new Map<string, FeatureSpecimen>()
        for (const sample of samples) {
          if (cancelled) {
            return
          }
          if (!sample.text) {
            continue
          }
          const { text, tokensByCluster } = buildPlaceholderText(
            parsePreviewSegments(sample.text)
          )
          const shape = (features: string[]) =>
            shapeTextWithHarfBuzz(buffer, text, {
              features,
              includeGlyphShapes: true,
              glyphTokens: tokensByCluster,
              script: sample.language?.hbScript,
              language: sample.language?.hbLanguage,
            })
          const [before, after] = await Promise.all([
            shape(allOff),
            shape([
              ...allOff.filter((entry) => entry !== `-${sample.tag}`),
              `+${sample.tag}`,
            ]),
          ])
          if (!before.ok || !after.ok) {
            continue
          }
          const unitsPerEm = after.unitsPerEm ?? 1000
          const specimen = {
            before: { glyphs: before.glyphs, unitsPerEm },
            after: { glyphs: after.glyphs, unitsPerEm },
          }
          byTag.set(sample.tag, {
            ...specimen,
            changed: !hasSameShape(specimen.before, specimen.after),
          })
        }
        if (!cancelled) {
          setResult({
            state: openTypeFeatures,
            masterId: activeMasterId,
            byTag,
            error: null,
          })
        }
      } catch (error) {
        if (!cancelled) {
          setResult({
            state: openTypeFeatures,
            masterId: activeMasterId,
            byTag: new Map(),
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [activeMasterId, enabled, fontData, openTypeFeatures, samples])

  const current =
    result?.state === openTypeFeatures && result?.masterId === activeMasterId
      ? result
      : null
  return {
    byTag: current?.byTag ?? null,
    error: current?.error ?? null,
    isLoading: enabled && !current,
  }
}
