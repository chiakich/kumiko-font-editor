import type { SaveDraftSnapshotInput } from '@/lib/project/draftSave'
import { GlyphSaveError } from '@/lib/project/glyphSaveError'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'
import { createWorkerRpcClient } from '@/lib/workers/createWorkerRpcClient'

interface WorkerSuccessResponse {
  type: 'draft-save-success'
  payload: {
    requestId: string
  }
}

interface WorkerErrorResponse {
  type: 'draft-save-error'
  payload: {
    requestId: string
    message: string
    // Such as QuotaExceededError.
    name?: string
    failedGlyphIds?: string[]
  }
}

type WorkerResponse = WorkerSuccessResponse | WorkerErrorResponse

const toSaveError = ({
  message,
  name = 'Error',
  failedGlyphIds,
}: WorkerErrorResponse['payload']) =>
  failedGlyphIds
    ? new GlyphSaveError(failedGlyphIds, message)
    : Object.assign(new Error(message), { name })

const client = createWorkerRpcClient<WorkerResponse, string>({
  createWorker: () =>
    new Worker(new URL('../../workers/draftSaveWorker.ts', import.meta.url), {
      type: 'module',
    }),
  createRequestId: (sequence) => `draft-save-${sequence}`,
  getRequestId: (response) => response.payload?.requestId,
  toOutcome: (response) =>
    response.type === 'draft-save-success'
      ? { status: 'success', value: undefined }
      : { status: 'error', error: toSaveError(response.payload) },
  workerErrorMessage: 'Draft save worker failed.',
})

let isPrepared = false

// Fetched early: once the site is updated, an open tab can no longer get it.
export const prepareDraftSaveWorker = () => {
  try {
    client.post({ type: 'prepare' })
    isPrepared = true
  } catch (error) {
    console.warn('Starting the draft save worker failed.', error)
  }
}

// The worker keeps its connection until this page has saved for the last time.
export const releaseDraftSaveWorker = () => {
  if (!isPrepared) return
  isPrepared = false
  client.post({ type: 'release' })
}

export const saveDraftSnapshotInWorker = (input: SaveDraftSnapshotInput) =>
  client.request<void>((requestId) => ({
    type: 'save-draft-snapshot',
    payload: { ...input, requestId },
  }))

export const saveProjectUiStateInWorker = (input: {
  projectId: string
  projectUiState: KumikoProjectUiState | null
}) =>
  client.request<void>((requestId) => ({
    type: 'save-project-ui-state',
    payload: { ...input, requestId },
  }))
