import { describe, expect, it } from 'vitest'
import {
  createAnalysisReceiver,
  createAnalysisSender,
} from '@/lib/qualityCheck/analysisTransfer'
import type { PopulationAnalysis } from '@/lib/qualityCheck/populationAnalysis'

const mapOf = (count: number): Map<string, unknown> =>
  new Map(Array.from({ length: count }, (_, i) => [`k${i}`, { value: i }]))

const makeAnalysis = (referenceData: unknown) =>
  ({
    baseline: { sampleCount: 3 },
    ruler: null,
    radar: {
      sampleCount: 3,
      strata: {
        windows: Array.from({ length: 60 }, (_, i) => ({ center: i })),
        other: 1,
      },
      referenceData,
      partLayoutsByCharacter: mapOf(2500),
      partSpacingBaselineByGlyphId: mapOf(1000),
      samePartGroups: mapOf(0),
      evaluationByGlyphId: mapOf(1),
      suspects: [{ value: 0 }],
    },
  }) as unknown as PopulationAnalysis

const connect = () => {
  const send = createAnalysisSender()
  const receiver = createAnalysisReceiver()
  return (analysis: PopulationAnalysis) => {
    const { frame, parts } = structuredClone(send(analysis))
    parts.forEach((part) => receiver.addPart(part))
    return { received: receiver.finish(frame), parts }
  }
}

const REFERENCE_DATA = {
  id: 'reference',
  residualsByCharacter: Object.fromEntries(mapOf(1500)),
}

describe('analysis transfer', () => {
  it('puts the parts together again', () => {
    const analysis = makeAnalysis(REFERENCE_DATA)
    const { received, parts } = connect()(analysis)

    expect(received).toEqual(analysis)
    expect(parts.length).toBe(3 + 1 + 1 + 3 + 2)
  })

  it('sends only what changed, and leaves earlier results alone', () => {
    const transfer = connect()
    const first = transfer(makeAnalysis(REFERENCE_DATA)).received
    const firstCopy = structuredClone(first)
    expect(transfer(makeAnalysis(REFERENCE_DATA)).parts).toEqual([])

    const next = makeAnalysis(REFERENCE_DATA)
    next.radar!.partLayoutsByCharacter.set('k3', { value: 'new' } as never)
    next.radar!.partLayoutsByCharacter.set('added', { value: 1 } as never)
    next.radar!.partSpacingBaselineByGlyphId.delete('k5')
    next.radar!.strata.windows.splice(50)
    const { received, parts } = transfer(next)

    expect(received).toEqual(next)
    expect(
      parts.map(({ entries, removedKeys }) => [
        entries.map(([key]) => key),
        removedKeys.length,
      ])
    ).toEqual([
      [['k3', 'added'], 0],
      [[], 1],
      [[], 10],
    ])
    expect(first).toEqual(firstCopy)
    expect(received.radar!.evaluationByGlyphId).toBe(
      first.radar!.evaluationByGlyphId
    )
  })

  it('takes analyses without reference data or radar in between', () => {
    const transfer = connect()
    const withoutReference = makeAnalysis(null)
    const empty = { ...withoutReference, radar: null }
    for (const analysis of [
      empty,
      makeAnalysis(REFERENCE_DATA),
      withoutReference,
      empty,
      makeAnalysis(REFERENCE_DATA),
    ]) {
      expect(transfer(analysis).received).toEqual(analysis)
    }
  })
})
