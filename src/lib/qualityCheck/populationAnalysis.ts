import { findFaultHabits } from '@/lib/qualityCheck/faultHabits'
import type { OutlineFaultKind } from '@/lib/qualityCheck/outlineFaults'
import type { ResolvedFont } from '@/lib/qualityCheck/resolvedGlyph'
import { buildFontGeometrySamples } from '@/lib/qualityCheck/glyphSampling'
import {
  buildStructureBaseline,
  type StructureBaseline,
} from '@/lib/qualityCheck/structureMetrics'
import {
  buildStructureRuler,
  type StructureRuler,
} from '@/lib/qualityCheck/structureRuler'
import {
  computeRadarFromSamples,
  type RadarReferenceData,
  type RadarAnalysis,
} from '@/lib/qualityCheck/qualityRadar'
import type { SemanticPartLayout } from '@/lib/qualityCheck/partSpacingMetrics'

/**
 * 母體分析：整套字體唯一的重計算點。一次 flatten 取樣後，
 * 結構基準與離群偵測共用同一組 sample。純函數、不依賴 store，
 * 是 Worker 的執行單元。
 */
export interface PopulationAnalysis {
  baseline: StructureBaseline | null
  ruler: StructureRuler | null
  radar: RadarAnalysis | null
  faultHabits: OutlineFaultKind[]
}

export const runPopulationAnalysis = (
  resolvedFont: ResolvedFont,
  semanticEnclosureChars?: ReadonlySet<string>,
  referenceData?: RadarReferenceData | null,
  partLayoutsByCharacter?: ReadonlyMap<string, SemanticPartLayout>
): PopulationAnalysis => {
  const samples = buildFontGeometrySamples(resolvedFont, partLayoutsByCharacter)
  const ruler = buildStructureRuler(samples, resolvedFont.bodyBox)
  return {
    baseline: buildStructureBaseline(samples, resolvedFont.bodyBox),
    ruler,
    faultHabits: findFaultHabits(
      Object.values(resolvedFont.glyphs),
      resolvedFont.bodyBox.unitsPerEm
    ),
    radar: computeRadarFromSamples(
      samples,
      resolvedFont.bodyBox,
      semanticEnclosureChars,
      referenceData
    ),
  }
}
