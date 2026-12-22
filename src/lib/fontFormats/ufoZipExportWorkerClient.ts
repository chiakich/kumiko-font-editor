import type {
  ZipExportProgress,
  ZipExportRequest,
  ZipExportResponse,
} from '@/workers/ufoZipExportWorker'

export const exportUfoAsZipBlob = ({
  onProgress,
  ...request
}: ZipExportRequest & {
  onProgress?: (progress: ZipExportProgress) => void
}): Promise<{ totalGlyphs: number; blob: Blob }> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('../../workers/ufoZipExportWorker.ts', import.meta.url),
      { type: 'module' }
    )

    worker.onmessage = ({ data }: MessageEvent<ZipExportResponse>) => {
      if (data.type === 'zip-progress') {
        onProgress?.(data.payload)
        return
      }
      worker.terminate()
      if (data.type === 'zip-success') resolve(data.payload)
      else reject(new Error(data.payload.message))
    }

    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message || 'UFO zip export worker failed'))
    }

    worker.postMessage(request)
  })
