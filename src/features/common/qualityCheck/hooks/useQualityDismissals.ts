import { useEffect } from 'react'
import { create } from 'zustand'
import { useStore } from '@/store'
import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import { faultDismissalKey } from '@/lib/qualityCheck/glyphFaults'
import type { OutlineFault } from '@/lib/qualityCheck/outlineFaults'
import {
  dismissReasons,
  type QualityDismissals,
} from '@/lib/qualityCheck/qualityDismissals'
import type { RadarGlyphEvaluation } from '@/lib/qualityCheck/qualityRadar'

// Kept in this browser only, next to the project but not part of the font.
const UI_KEY = 'qualityDismissals'
const NONE: QualityDismissals = {}

const useDismissalStore = create<{
  projectId: string | null
  dismissals: QualityDismissals
}>(() => ({ projectId: null, dismissals: NONE }))

let saving = Promise.resolve()

const change = (update: (before: QualityDismissals) => QualityDismissals) => {
  const { projectId, dismissals } = useDismissalStore.getState()
  if (!projectId || projectId !== useStore.getState().projectId) return
  useDismissalStore.setState({ dismissals: update(dismissals) })
  // Another tab may have saved its own since they were loaded.
  saving = saving
    .then(async () => {
      const stored = await loadKumikoUiValue<QualityDismissals>(
        projectId,
        UI_KEY
      )
      await saveKumikoUiValue(projectId, UI_KEY, update(stored ?? NONE))
    })
    .catch(console.warn)
}

export const dismissEvaluation = (evaluation: RadarGlyphEvaluation) =>
  change((before) => ({
    ...before,
    [evaluation.glyphId]: dismissReasons(
      evaluation,
      before[evaluation.glyphId]
    ),
  }))

export const dismissFault = (glyphId: string, fault: OutlineFault) =>
  change((before) => ({
    ...before,
    [glyphId]: { ...before[glyphId], [faultDismissalKey(fault)]: 1 },
  }))

export const restoreDismissed = (glyphIds: string[]) =>
  change((before) =>
    Object.fromEntries(
      Object.entries(before).filter(([glyphId]) => !glyphIds.includes(glyphId))
    )
  )

export const loadQualityDismissals = (projectId: string) =>
  saving.then(() => loadKumikoUiValue<QualityDismissals>(projectId, UI_KEY))

export const useQualityDismissals = (): QualityDismissals => {
  const projectId = useStore((state) => state.projectId)
  useEffect(() => {
    if (!projectId || useDismissalStore.getState().projectId === projectId) {
      return
    }
    // Set after loading, so that nothing is saved over what is stored.
    loadQualityDismissals(projectId)
      .then((stored) => {
        if (useStore.getState().projectId === projectId) {
          useDismissalStore.setState({ projectId, dismissals: stored ?? NONE })
        }
      })
      .catch(console.warn)
  }, [projectId])
  return useDismissalStore((state) =>
    state.projectId === projectId ? state.dismissals : NONE
  )
}
