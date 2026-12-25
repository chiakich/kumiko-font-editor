/// <reference lib="webworker" />

import {
  packResults,
  unpackOutlines,
  uniteOutline,
  type OutlineTarget,
} from '@/lib/overlaps/outlineBatch'

export interface UniteRequest {
  requestId: number
  outlines: Float64Array
  target: OutlineTarget
}

self.onmessage = ({ data }: MessageEvent<UniteRequest>) => {
  const { requestId, outlines, target } = data
  const results = unpackOutlines(outlines).map((commands) =>
    uniteOutline(commands, target)
  )
  const packed = packResults(results)
  self.postMessage({ requestId, results: packed }, [packed.buffer])
}
