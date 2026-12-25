/// <reference lib="webworker" />
import {
  saveDraftSnapshot,
  type SaveDraftSnapshotInput,
} from '@/lib/project/draftSave'
import { GlyphSaveError } from '@/lib/project/glyphSaveError'
import { holdDatabase } from '@/lib/project/persistence'
import { saveProjectUiState } from '@/lib/project/projectRepository'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'

interface SaveDraftSnapshotRequest {
  type: 'save-draft-snapshot'
  payload: SaveDraftSnapshotInput & {
    requestId: string
  }
}

interface SaveUiStateRequest {
  type: 'save-project-ui-state'
  payload: {
    requestId: string
    projectId: string
    projectUiState: KumikoProjectUiState | null
  }
}

interface SaveSuccessResponse {
  type: 'draft-save-success'
  payload: {
    requestId: string
  }
}

interface SaveErrorResponse {
  type: 'draft-save-error'
  payload: {
    requestId: string
    message: string
    name?: string
    failedGlyphIds?: string[]
  }
}

type DraftSaveRequest = SaveDraftSnapshotRequest | SaveUiStateRequest
type DatabaseMessage = { type: 'prepare' | 'release'; payload?: undefined }
type DraftSaveResponse = SaveSuccessResponse | SaveErrorResponse

const postSuccess = (requestId: string) => {
  const message: DraftSaveResponse = {
    type: 'draft-save-success',
    payload: { requestId },
  }
  self.postMessage(message)
}

const postError = (requestId: string, error: unknown) => {
  const message: DraftSaveResponse = {
    type: 'draft-save-error',
    payload: {
      requestId,
      message: error instanceof Error ? error.message : 'Unable to save draft.',
      name: error instanceof Error ? error.name : undefined,
      failedGlyphIds:
        error instanceof GlyphSaveError ? error.glyphIds : undefined,
    },
  }
  self.postMessage(message)
}

let release: (() => void) | null = null

self.onmessage = async (
  event: MessageEvent<DraftSaveRequest | DatabaseMessage>
) => {
  const request = event.data
  if (request?.type === 'prepare') {
    // Connected early: none can while another tab waits to upgrade.
    release ??= holdDatabase()
    return
  }
  if (request?.type === 'release') {
    release?.()
    release = null
    return
  }
  if (!request?.payload?.requestId) {
    return
  }

  try {
    if (request.type === 'save-project-ui-state') {
      await saveProjectUiState(
        request.payload.projectId,
        request.payload.projectUiState
      )
      postSuccess(request.payload.requestId)
      return
    }

    if (request.type === 'save-draft-snapshot') {
      const { requestId, ...input } = request.payload
      await saveDraftSnapshot(input)
      postSuccess(requestId)
    }
  } catch (error) {
    postError(request.payload.requestId, error)
  }
}

export {}
