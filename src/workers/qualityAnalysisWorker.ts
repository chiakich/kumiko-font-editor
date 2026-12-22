import { runPopulationAnalysis } from '@/lib/qualityCheck/populationAnalysis'
import { getDefaultRadarReferenceData } from '@/lib/qualityCheck/radarReferenceData'
import { getSemanticStructureData } from '@/lib/qualityCheck/semanticStructure'
import {
  applyGlyphTransfer,
  type GlyphTransferChunk,
} from '@/lib/qualityCheck/glyphTransfer'
import type { ResolvedFont } from '@/lib/qualityCheck/resolvedGlyph'
import type { RadarReferenceData } from '@/lib/qualityCheck/qualityRadar'

/**
 * 母體幾何分析 Worker：接收主執行緒已解析好的純資料字形，
 * 在背景執行緒做攤平 + 統計，避免阻塞 UI。
 * GlyphWiki 語意結構資料由 Worker 自行載入（一次性、有快取），
 * 載入失敗時分析照常進行，只是少了語意分組。
 */
interface AnalyzeMessage {
  type: 'analyze'
  payload: {
    requestId: number
    bodyBox: ResolvedFont['bodyBox']
    referenceData?: RadarReferenceData | null
  }
}

interface SyncGlyphsMessage {
  type: 'sync-glyphs'
  payload: GlyphTransferChunk
}

const heldGlyphs: ResolvedFont['glyphs'] = {}

self.onmessage = async (
  event: MessageEvent<AnalyzeMessage | SyncGlyphsMessage>
) => {
  if (event.data.type === 'sync-glyphs') {
    applyGlyphTransfer(heldGlyphs, event.data.payload)
    return
  }

  const { requestId, bodyBox, referenceData } = event.data.payload
  const post = (self as DedicatedWorkerGlobalScope).postMessage.bind(self)

  try {
    const [semanticStructure, resolvedReferenceData] = await Promise.all([
      getSemanticStructureData(),
      referenceData === undefined
        ? getDefaultRadarReferenceData()
        : Promise.resolve(referenceData),
    ])
    const analysis = runPopulationAnalysis(
      { glyphs: heldGlyphs, bodyBox },
      semanticStructure.enclosureCharacters,
      resolvedReferenceData,
      semanticStructure.partLayoutsByCharacter
    )
    post({ type: 'analysis-success', payload: { requestId, analysis } })
  } catch (error) {
    post({
      type: 'analysis-error',
      payload: {
        requestId,
        message: error instanceof Error ? error.message : '幾何分析失敗',
      },
    })
  }
}
