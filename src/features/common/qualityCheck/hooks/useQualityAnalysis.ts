import { useEffect, useState } from 'react'
import type { FontData } from '@/domain'
import { createFontTransfer } from '@/features/common/qualityCheck/wholeFont'
import { yieldToPage } from '@/lib/yieldToPage'
import { getStructureBodyBox } from '@/lib/qualityCheck/hanClassification'
import {
  createAnalysisReceiver,
  type AnalysisPart,
} from '@/lib/qualityCheck/analysisTransfer'
import type { PopulationAnalysis } from '@/lib/qualityCheck/populationAnalysis'
import type { RadarReferenceData } from '@/lib/qualityCheck/qualityRadar'

interface AnalysisFrameMessage {
  type: 'analysis-frame'
  payload: { requestId: number; analysis: PopulationAnalysis }
}

interface AnalysisPartMessage {
  type: 'analysis-part'
  payload: { requestId: number; part: AnalysisPart }
}

interface AnalysisSuccessMessage {
  type: 'analysis-success'
  payload: { requestId: number }
}

interface AnalysisErrorMessage {
  type: 'analysis-error'
  payload: { requestId: number; message: string }
}

type WorkerResponse =
  | AnalysisFrameMessage
  | AnalysisPartMessage
  | AnalysisSuccessMessage
  | AnalysisErrorMessage

type AnalysisMessageEvent = MessageEvent<WorkerResponse>

let workerInstance: Worker | null = null
let takeFontChanges = createFontTransfer()
let analysisReceiver = createAnalysisReceiver()

const getWorker = () => {
  if (!workerInstance) {
    workerInstance = new Worker(
      new URL('../../../../workers/qualityAnalysisWorker.ts', import.meta.url),
      { type: 'module' }
    )
  }
  return workerInstance
}

const discardWorker = () => {
  workerInstance?.terminate()
  workerInstance = null
  takeFontChanges = createFontTransfer()
  analysisReceiver = createAnalysisReceiver()
}

// requestId 必須跨 hook 實例唯一：worker 是單例，多個 hook（編輯頁
// insight + 品質 modal）同時掛 listener 時，各自的計數器會互相接受對方的結果。
let nextRequestId = 0

/**
 * 同一份 fontData 快照只解析、傳輸、計算一次，所有 hook 共用同一個
 * promise，避免重複的主執行緒 resolve + structured clone 卡頓。
 */
interface AnalysisRequest {
  promise: Promise<PopulationAnalysis>
  waiterCount: number
}

const analysisCache = new WeakMap<
  FontData,
  Map<RadarReferenceData | null | undefined, AnalysisRequest>
>()

const MAX_BUSY_MS = 8

const analyzeInWorker = (
  fontData: FontData,
  referenceData?: RadarReferenceData | null
) =>
  new Promise<PopulationAnalysis>((resolve, reject) => {
    const worker = getWorker()
    nextRequestId += 1
    const requestId = nextRequestId
    let hasFailed = false
    let frame: PopulationAnalysis | null = null
    const stopListening = () => {
      worker.removeEventListener('message', handleMessage)
      worker.removeEventListener('error', handleFailure)
      worker.removeEventListener('messageerror', handleFailure)
    }
    const handleFailure = () => {
      hasFailed = true
      stopListening()
      discardWorker()
      reject(new Error('The quality analysis worker stopped.'))
    }
    const receive = ({ data: { type, payload } }: AnalysisMessageEvent) => {
      if (payload.requestId !== requestId) {
        return
      }
      if (type === 'analysis-frame') {
        frame = payload.analysis
      } else if (type === 'analysis-part') {
        analysisReceiver.addPart(payload.part)
      } else {
        stopListening()
        if (type === 'analysis-success') {
          resolve(analysisReceiver.finish(frame!))
        } else {
          // It may have counted parts as sent that never arrived.
          discardWorker()
          reject(new Error(payload.message))
        }
      }
    }
    // Reading `data` is the slow part, so that waits for its turn too.
    const waiting: AnalysisMessageEvent[] = []
    let isReceiving = false
    const handleMessage = async (event: AnalysisMessageEvent) => {
      waiting.push(event)
      if (isReceiving) {
        return
      }
      isReceiving = true
      while (waiting.length > 0 && !hasFailed) {
        await yieldToPage()
        const startedAt = performance.now()
        while (
          waiting.length > 0 &&
          !hasFailed &&
          performance.now() - startedAt < MAX_BUSY_MS
        ) {
          receive(waiting.shift()!)
        }
      }
      isReceiving = false
    }
    worker.addEventListener('message', handleMessage)
    // A worker that cannot load fails while the glyphs are still being sent.
    worker.addEventListener('error', handleFailure)
    worker.addEventListener('messageerror', handleFailure)

    const send = async () => {
      let startedAt = performance.now()
      for await (const chunk of takeFontChanges(fontData)) {
        if (hasFailed) {
          return
        }
        worker.postMessage({ type: 'sync-glyphs', payload: chunk })
        if (performance.now() - startedAt > MAX_BUSY_MS) {
          await yieldToPage()
          startedAt = performance.now()
        }
      }
      if (hasFailed) {
        return
      }
      worker.postMessage({
        type: 'analyze',
        payload: {
          requestId,
          bodyBox: getStructureBodyBox(fontData),
          referenceData,
        },
      })
    }
    send().catch((error: unknown) => {
      stopListening()
      reject(error)
    })
  })

// The worker holds one font at a time, so analyses must not interleave.
let lastAnalysis: Promise<unknown> = Promise.resolve()

const joinAnalysis = (
  fontData: FontData,
  referenceData?: RadarReferenceData | null
) => {
  const requests = analysisCache.get(fontData) ?? new Map()
  analysisCache.set(fontData, requests)
  const known: AnalysisRequest | undefined = requests.get(referenceData)
  if (known) {
    known.waiterCount += 1
    return known
  }
  const promise = lastAnalysis.then(() => {
    // Each takes seconds in a large font, longer than a look at a character.
    if (request.waiterCount === 0) {
      requests.delete(referenceData)
      throw new Error('Nobody waits for this analysis any more.')
    }
    return analyzeInWorker(fontData, referenceData)
  })
  const request: AnalysisRequest = { promise, waiterCount: 1 }
  requests.set(referenceData, request)
  lastAnalysis = promise.catch(() => {
    requests.delete(referenceData)
  })
  return request
}

export const requestQualityAnalysis = (
  fontData: FontData,
  referenceData?: RadarReferenceData | null
): Promise<PopulationAnalysis> => joinAnalysis(fontData, referenceData).promise

export interface QualityAnalysisState {
  analysis: PopulationAnalysis | null
  isAnalyzing: boolean
  error: string | null
}

/**
 * 在 Worker 背景執行母體幾何分析。字形解析（脫離 store）在主執行緒做一次，
 * 重計算（攤平 + 統計）丟到 Worker，避免大字體卡住 UI。
 * fontData 變動時自動重算，只採用最後一次請求的結果。
 */
interface WorkerResult {
  /** 此結果對應的 fontData；用來推導「是否仍在分析最新字體」 */
  source: FontData | null
  analysis: PopulationAnalysis | null
  error: string | null
}

export const useQualityAnalysis = (
  fontData: FontData | null | undefined,
  enabled: boolean,
  referenceData?: RadarReferenceData | null
): QualityAnalysisState => {
  // 唯一的 setState 在 worker 回應（非同步）；analyzing 狀態純由衍生取得，
  // 不在 effect 內同步 setState，避免 cascading render。
  const [result, setResult] = useState<WorkerResult>({
    source: null,
    analysis: null,
    error: null,
  })

  useEffect(() => {
    if (!enabled || !fontData) {
      return
    }

    // effect 已被新一輪取代（fontData 變動）時丟棄過期結果
    let cancelled = false
    const request = joinAnalysis(fontData, referenceData)
    request.promise.then(
      (analysis) => {
        if (!cancelled) {
          setResult({ source: fontData, analysis, error: null })
        }
      },
      (error: Error) => {
        if (!cancelled) {
          setResult({ source: fontData, analysis: null, error: error.message })
        }
      }
    )

    return () => {
      cancelled = true
      request.waiterCount -= 1
    }
  }, [enabled, fontData, referenceData])

  const ready = enabled && Boolean(fontData)
  if (!ready) {
    return { analysis: null, isAnalyzing: false, error: null }
  }
  // 最後分析的字體不是當前字體 → 仍在背景計算
  const isAnalyzing = result.source !== fontData
  return {
    analysis: result.analysis,
    isAnalyzing,
    error: isAnalyzing ? null : result.error,
  }
}
