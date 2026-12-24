// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData } from '@/domain'
import { createAnalysisSender } from '@/lib/qualityCheck/analysisTransfer'
import type { PopulationAnalysis } from '@/lib/qualityCheck/populationAnalysis'

const makeAnalysis = (prefix: string, count: number) =>
  ({
    faultHabits: [],
    radar: {
      strata: { windows: [] },
      referenceData: null,
      partLayoutsByCharacter: new Map(),
      partSpacingBaselineByGlyphId: new Map(),
      samePartGroups: new Map(),
      evaluationByGlyphId: new Map(
        Array.from({ length: count }, (_, i) => [`${prefix}${i}`, { value: i }])
      ),
      suspects: [],
    },
  }) as unknown as PopulationAnalysis

type Reply = (worker: FakeWorker, requestId: number) => void
const replies: Reply[] = []

class FakeWorker extends EventTarget {
  send = createAnalysisSender()
  terminate() {}
  postMessage({ type, payload }: { type: string; payload: never }) {
    if (type === 'analyze') {
      const { requestId } = payload as { requestId: number }
      setTimeout(() => replies.shift()!(this, requestId))
    }
  }
  say(type: string, payload: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: { type, payload } }))
  }
  sendParts(requestId: number, analysis: PopulationAnalysis, count?: number) {
    const { frame, parts } = this.send(analysis)
    this.say('analysis-frame', { requestId, analysis: frame })
    parts
      .slice(0, count)
      .forEach((part) => this.say('analysis-part', { requestId, part }))
  }
}

const sendAll =
  (analysis: PopulationAnalysis): Reply =>
  (worker, requestId) => {
    worker.sendParts(requestId, analysis)
    worker.say('analysis-success', { requestId })
  }

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('Worker', FakeWorker)
})

const analyzeTwice = async () => {
  const { useQualityAnalysis } =
    await import('@/features/common/qualityCheck/hooks/useQualityAnalysis')
  const makeFont = () => ({ glyphs: {} }) as FontData
  const { result, rerender } = renderHook(
    ({ font }) => useQualityAnalysis(font, true, null),
    { initialProps: { font: makeFont() } }
  )
  await waitFor(() => expect(result.current.error).toBeTruthy())
  rerender({ font: makeFont() })
  await waitFor(() => expect(result.current.analysis).toBeTruthy())
  return [...result.current.analysis!.radar!.evaluationByGlyphId.keys()]
}

it('drops what a worker sent before it stopped', async () => {
  replies.push(
    (worker, requestId) => {
      worker.sendParts(requestId, makeAnalysis('old', 3000))
      worker.dispatchEvent(new Event('error'))
    },
    sendAll(makeAnalysis('new', 10))
  )

  expect((await analyzeTwice()).length).toBe(10)
})

it('gets everything again after an analysis that failed on the way', async () => {
  const analysis = makeAnalysis('glyph', 3000)
  replies.push((worker, requestId) => {
    worker.sendParts(requestId, analysis, 1)
    worker.say('analysis-error', { requestId, message: 'Out of memory' })
  }, sendAll(analysis))

  expect((await analyzeTwice()).length).toBe(3000)
})
