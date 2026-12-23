import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import type { TracingBox } from '@/lib/tracingImage/placement'

export interface TracingImageRecord {
  picture: Blob
  box: TracingBox
}

const SHEET_KEY = 'tracingSheet'
const imageKeyOf = (glyphId: string) => `tracingImage:${glyphId}`

// One after another, so that a glyph is never read before it is written.
let queue: Promise<unknown> = Promise.resolve()
const inOrder = <T>(run: () => Promise<T>) => {
  const result = queue.then(run)
  queue = result.catch(() => undefined)
  return result
}

export const loadTracingImage = (projectId: string, glyphId: string) =>
  inOrder(() =>
    loadKumikoUiValue<TracingImageRecord>(projectId, imageKeyOf(glyphId))
  )

export const saveTracingImage = (
  projectId: string,
  glyphId: string,
  record: TracingImageRecord | null
) => inOrder(() => saveKumikoUiValue(projectId, imageKeyOf(glyphId), record))

// The old name keeps its picture, because renaming can be undone.
export const copyTracingImage = (
  projectId: string,
  fromGlyphId: string,
  toGlyphId: string
) =>
  inOrder(async () => {
    const record = await loadKumikoUiValue<TracingImageRecord>(
      projectId,
      imageKeyOf(fromGlyphId)
    )
    if (record) {
      await saveKumikoUiValue(projectId, imageKeyOf(toGlyphId), record)
    }
  })

export const loadTracingSheet = (projectId: string) =>
  inOrder(() => loadKumikoUiValue<Blob>(projectId, SHEET_KEY))

export const saveTracingSheet = (projectId: string, sheet: Blob) =>
  inOrder(() => saveKumikoUiValue(projectId, SHEET_KEY, sheet))
