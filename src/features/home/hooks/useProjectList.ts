import { useCallback, useEffect, useState } from 'react'
import { reportDatabaseError } from '@/features/common/projectUpdates/databaseNotices'
import { saveProofText } from '@/lib/preferences/proofText'
import {
  deleteKumikoProject,
  listProjectSummaries,
  loadProjectDraftMetadata,
  renameKumikoProject,
} from '@/lib/project/projectRepository'
import type { KumikoProjectSummary } from '@/lib/project/projectTypes'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'
import type { FontData } from '@/domain'

export interface LoadedKumikoProject {
  id: string
  title: string
  fontData: FontData
  projectMetadata: Record<string, unknown> | null
  projectUiState?: KumikoProjectUiState | null
  projectSourceFormat: KumikoProjectSummary['projectSourceFormat']
  projectRoundTripFormat: KumikoProjectSummary['projectRoundTripFormat']
}

export const useProjectList = () => {
  const [projects, setProjects] = useState<KumikoProjectSummary[]>([])
  const [hasReadProjects, setHasReadProjects] = useState(false)

  useEffect(() => {
    listProjectSummaries()
      .then((read) => {
        setProjects(read)
        setHasReadProjects(true)
      })
      .catch((error) => {
        console.error(error)
        reportDatabaseError(error)
      })
  }, [])

  const upsertProjectSummary = useCallback((project: KumikoProjectSummary) => {
    setProjects((current) => [
      project,
      ...current.filter((item) => item.id !== project.id),
    ])
  }, [])

  const openProject = useCallback(
    async (
      project: KumikoProjectSummary
    ): Promise<LoadedKumikoProject | null> => {
      const draft = await loadProjectDraftMetadata(project.id)
      if (!draft?.fontData) {
        return null
      }

      return {
        id: draft.id,
        title: draft.title,
        fontData: draft.fontData,
        projectMetadata: draft.projectMetadata ?? null,
        projectUiState: draft.projectUiState ?? null,
        projectSourceFormat: draft.projectSourceFormat ?? null,
        projectRoundTripFormat: draft.projectRoundTripFormat ?? null,
      }
    },
    []
  )

  const renameProject = useCallback(
    async (projectId: string, title: string) => {
      await renameKumikoProject(projectId, title)
      setProjects((current) =>
        current.map((project) =>
          project.id === projectId ? { ...project, title } : project
        )
      )
    },
    []
  )

  const deleteProject = useCallback(async (projectId: string) => {
    await deleteKumikoProject(projectId)
    saveProofText(projectId, '')
    setProjects((current) =>
      current.filter((project) => project.id !== projectId)
    )
  }, [])

  return {
    projects,
    hasReadProjects,
    upsertProjectSummary,
    openProject,
    renameProject,
    deleteProject,
  }
}
