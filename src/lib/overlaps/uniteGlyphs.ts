import type { GlyphData } from '@/domain'
import {
  drawExportOutline,
  type UnitedOutlines,
} from '@/lib/fontFormats/fontBinaryFormat'
import {
  packOutlines,
  packResults,
  uniteOutline,
  unpackResults,
  type OutlineTarget,
} from '@/lib/overlaps/outlineBatch'
import { createWorkerRpcClient } from '@/lib/workers/createWorkerRpcClient'
import { createPacer } from '@/lib/yieldToPage'

const BATCH_SIZE = 128
const MAX_WORKERS = 3

// Leaves a core for the page, which draws the outlines and the progress.
const countWorkers = () =>
  typeof Worker === 'undefined'
    ? 1
    : Math.max(
        1,
        Math.min(MAX_WORKERS, (navigator.hardwareConcurrency || 2) - 1)
      )

type Outline = ReturnType<typeof drawExportOutline>['commands']

const uniteHere = async (outlines: Outline[], target: OutlineTarget) => {
  const letPageGoOn = createPacer()
  const results = []
  for (const outline of outlines) {
    results.push(uniteOutline(outline, target))
    await letPageGoOn()
  }
  return packResults(results)
}

const startUniting = (target: OutlineTarget) => {
  let worker: Worker | null = null
  const client = createWorkerRpcClient<{
    requestId: number
    results: Float32Array
  }>({
    createWorker: () => {
      worker = new Worker(
        new URL('../../workers/overlapWorker.ts', import.meta.url),
        { type: 'module' }
      )
      return worker
    },
    getRequestId: ({ requestId }) => requestId,
    toOutcome: ({ results }) => ({ status: 'success', value: results }),
  })
  let isBroken = typeof Worker === 'undefined'
  return {
    unite: async (outlines: Outline[]) => {
      if (isBroken) return uniteHere(outlines, target)
      const packed = packOutlines(outlines)
      return client
        .request<Float32Array>(
          (requestId) => ({ requestId, outlines: packed, target }),
          { transfer: [packed.buffer] }
        )
        .catch(() => {
          isBroken = true
          return uniteHere(outlines, target)
        })
    },
    stop: () => worker?.terminate(),
  }
}

export const uniteGlyphs = async (
  glyphs: GlyphData[],
  target: OutlineTarget,
  onProgress?: (progress: { completed: number; total: number }) => void
): Promise<UnitedOutlines> => {
  const glyphsById = new Map(glyphs.map((glyph) => [glyph.id, glyph]))
  const united: UnitedOutlines['united'] = new Map()
  const overlappingIds = new Set<string>()
  let next = 0
  let completed = 0
  const work = async () => {
    const { unite, stop } = startUniting(target)
    try {
      while (next < glyphs.length) {
        const batch = glyphs.slice(next, next + BATCH_SIZE)
        next += BATCH_SIZE
        const results = await unite(
          batch.map((glyph) => drawExportOutline(glyph, glyphsById).commands)
        )
        for (const { index, outline } of unpackResults(results)) {
          const { id } = batch[index]
          if (outline[0] > 0) united.set(id, outline)
          else overlappingIds.add(id)
        }
        completed += batch.length
        onProgress?.({ completed, total: glyphs.length })
      }
    } finally {
      stop()
    }
  }
  onProgress?.({ completed, total: glyphs.length })
  const workers = Math.min(
    countWorkers(),
    Math.ceil(glyphs.length / BATCH_SIZE)
  )
  await Promise.all(Array.from({ length: workers }, work))
  return { united, overlappingIds }
}
