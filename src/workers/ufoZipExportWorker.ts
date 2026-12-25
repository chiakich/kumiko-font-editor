/// <reference lib="webworker" />
import {
  markKumikoUfoExportClean,
  type KumikoUfoExportStateUpdate,
} from '@/lib/github/sync/kumikoUfoSync'
import { materializeUfoTree } from '@/lib/fontFormats/ufoMaterialize'
import { zipTextFiles } from '@/lib/fontFormats/zipFiles'
import { withDatabaseHeld } from '@/lib/project/persistence'

export interface ZipExportRequest {
  projectId: string
  markClean?: boolean
}

export interface ZipExportProgress {
  completed: number
  total: number
}

export type ZipExportResponse =
  | { type: 'zip-progress'; payload: ZipExportProgress }
  | { type: 'zip-success'; payload: { totalGlyphs: number; blob: Blob } }
  | { type: 'zip-error'; payload: { message: string } }

const GLYPHS_PER_PROGRESS = 64

const respond = (message: ZipExportResponse) => self.postMessage(message)

// Earlier versions staged the files here, and a closed tab left them behind.
const removeFormerStaging = async () => {
  const root = await navigator.storage.getDirectory()
  await root.removeEntry('__kumiko_zip_staging', { recursive: true })
}

const exportZip = async ({ projectId, markClean = true }: ZipExportRequest) => {
  const progress: ZipExportProgress = { completed: 0, total: 0 }
  const report = () =>
    respond({ type: 'zip-progress', payload: { ...progress } })
  const exportStateUpdates: KumikoUfoExportStateUpdate[] = []
  report()

  const blob = await zipTextFiles(
    materializeUfoTree({
      projectId,
      onTotal: (total) => {
        progress.total = total
        report()
      },
      onExportState: (update) => {
        if (markClean) exportStateUpdates.push(update)
      },
    }),
    ({ countsTowardTotal }) => {
      if (!countsTowardTotal) return
      progress.completed += 1
      if (progress.completed % GLYPHS_PER_PROGRESS === 0) report()
    }
  )
  if (exportStateUpdates.length > 0) {
    await markKumikoUfoExportClean(projectId, exportStateUpdates)
  }
  respond({
    type: 'zip-success',
    payload: { totalGlyphs: progress.total, blob },
  })
}

self.onmessage = async (event: MessageEvent<ZipExportRequest>) => {
  await removeFormerStaging().catch(() => {})
  try {
    await withDatabaseHeld(() => exportZip(event.data))
  } catch (error) {
    respond({
      type: 'zip-error',
      payload: {
        message:
          error instanceof Error
            ? error.message
            : 'UFO zip export worker failed',
      },
    })
  }
}
