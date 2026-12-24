import { useEffect } from 'react'
import { create } from 'zustand'
import { useStore } from '@/store'
import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import {
  faultDismissalKey,
  isFaultDismissal,
} from '@/lib/qualityCheck/glyphFaults'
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

// Outline hints and those of the comparison are listed apart.
const isOfKind = (kind: 'outline' | 'comparison') => (key: string) =>
  isFaultDismissal(key) === (kind === 'outline')

export const listDismissedGlyphIds = (
  dismissals: QualityDismissals,
  kind: 'outline' | 'comparison'
) =>
  Object.keys(dismissals).filter((glyphId) =>
    Object.keys(dismissals[glyphId]!).some(isOfKind(kind))
  )

export const restoreDismissed = (
  glyphIds: string[],
  kind?: 'outline' | 'comparison'
) =>
  change((before) =>
    Object.fromEntries(
      Object.entries(before).flatMap(([glyphId, dismissed]) => {
        if (!glyphIds.includes(glyphId)) return [[glyphId, dismissed]]
        const kept = Object.entries(dismissed).filter(
          ([key]) => kind && !isOfKind(kind)(key)
        )
        return kept.length > 0 ? [[glyphId, Object.fromEntries(kept)]] : []
      })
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
