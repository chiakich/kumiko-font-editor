import { useEffect, useMemo, useState } from 'react'
import type { FontData } from '@/domain'
import { useQualityDismissals } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { inspectGlyphs } from '@/features/common/qualityCheck/inspectGlyphs'
import type { OutlineFaultKind } from '@/lib/qualityCheck/outlineFaults'
import {
  buildQualityReport,
  type GlyphInspection,
} from '@/lib/qualityCheck/qualityLint'

interface Input {
  fontData: FontData | null
  // The same list as long as nothing has changed in it.
  glyphIds: string[]
  deletedCount?: number | null
  quietKinds: OutlineFaultKind[]
  isNeeded: boolean
  delayMs?: number
}

// How far a check is, which tells what its report can be relied on for.
export interface QualityProgress {
  isPending: boolean
  checkedCount: number
  glyphCount: number
  // Not checked, because they could not be read or the check failed.
  unreadCount: number
}

const NONE: GlyphInspection[] = []

export const useQualityReport = ({
  fontData,
  glyphIds,
  deletedCount = null,
  quietKinds,
  isNeeded,
  delayMs = 0,
}: Input) => {
  const dismissals = useQualityDismissals()
  const [result, setResult] = useState<{
    fontData: FontData | null
    glyphIds: string[]
    inspections: GlyphInspection[]
  }>({ fontData: null, glyphIds: [], inspections: NONE })
  const [progress, setProgress] = useState({ glyphIds, count: 0 })

  useEffect(() => {
    if (!isNeeded || !fontData) return
    let isCancelled = false
    const timer = setTimeout(() => {
      setProgress({ glyphIds, count: 0 })
      inspectGlyphs(fontData, glyphIds, {
        onProgress: (count) => {
          if (!isCancelled) setProgress({ glyphIds, count })
        },
        isCancelled: () => isCancelled,
      })
        .catch((error: unknown) => {
          console.warn(error)
          return NONE
        })
        .then((inspections) => {
          if (!isCancelled && inspections) {
            setResult({ fontData, glyphIds, inspections })
          }
        })
    }, delayMs)
    return () => {
      isCancelled = true
      clearTimeout(timer)
    }
  }, [delayMs, fontData, glyphIds, isNeeded])

  const report = useMemo(
    () =>
      buildQualityReport({
        fontData: result.fontData,
        inspections: isNeeded ? result.inspections : NONE,
        deletedCount,
        dismissals,
        quietKinds,
      }),
    [deletedCount, dismissals, isNeeded, quietKinds, result]
  )
  const isPending =
    isNeeded &&
    fontData !== null &&
    (result.fontData !== fontData || result.glyphIds !== glyphIds)
  const checkedCount = progress.glyphIds === glyphIds ? progress.count : 0
  const glyphCount = glyphIds.length
  const unreadCount = isNeeded
    ? result.glyphIds.length - result.inspections.length
    : 0
  return {
    report,
    progress: useMemo(
      (): QualityProgress => ({
        isPending,
        checkedCount,
        glyphCount,
        unreadCount,
      }),
      [checkedCount, glyphCount, isPending, unreadCount]
    ),
  }
}
