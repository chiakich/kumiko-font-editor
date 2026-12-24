import { useEffect, useMemo, useRef, useState } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import { useLockedPathIds } from '@/features/editor/locks/contourLocks'
import { useLayerSample } from '@/features/editor/partWeight/fontSample'
import {
  approachWeight,
  changePart,
  hasMoved,
  keyOfPart,
  listPart,
  measurePart,
  readPart,
  replaceChanged,
  type PartChange,
  type PartIssue,
  type PartSource,
} from '@/features/editor/partWeight/partWeightEdit'
import { useStableCallback } from '@/hooks/useStableCallback'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'
import {
  measurePartWeight,
  type PartWeight,
} from '@/lib/components/partWeight/readWeight'
import {
  findUsualWeight,
  measureSpacing,
  offerWeight,
  type WeightOffer,
} from '@/lib/components/partWeight/usualWeight'
import { useStore } from '@/store'
import type { OutlinePreview } from '@/store/types'

interface Pending {
  source: PartSource
  target: WeightTarget
  change: PartChange
  // Null when it was refused.
  preview: OutlinePreview | null
}

interface Done {
  source: PartSource
  key: string
  // Of the whole layer afterwards.
  paths: PartSource['paths']
  target: WeightTarget
  has: PartWeight['has']
  issue: PartIssue | null
}

export type PartOffer = WeightOffer & { from: 'font' | 'character' }

const readLayerNow = (glyphId: string) => {
  const glyph = useStore.getState().fontData?.glyphs[glyphId]
  return glyph ? activeLayer(glyph) : null
}

const clearPreview = (preview: OutlinePreview | null | undefined) => {
  const state = useStore.getState()
  if (preview && state.outlinePreview === preview) state.setOutlinePreview(null)
}

// The weight of the selected part. It is shown on the canvas while it changes
// and becomes one step to undo when it is set.
export const usePartWeight = (glyph: GlyphData, selectedNodeIds: string[]) => {
  const [pending, setPending] = useState<Pending | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const layer = activeLayer(glyph)
  const lockedPathIds = useLockedPathIds(glyph)
  const now = useMemo(
    () => readPart(glyph.id, layer, selectedNodeIds, lockedPathIds),
    [glyph.id, layer, selectedNodeIds, lockedPathIds]
  )
  const measured = useMemo(() => now && measurePart(now), [now])
  const sample = useLayerSample(layer, now !== null)

  // As long as nothing else changed, the next weight starts from the outline
  // that the last one started from, so that going back gives the same points.
  const isDoneHere =
    now !== null && done?.paths === now.paths && done.key === keyOfPart(now)
  const source = isDoneHere ? done.source : now
  // Heavy strokes can leave too little of their sides to tell them by.
  const has = isDoneHere ? done.has : measured?.has
  const reached = isDoneHere ? done.target : undefined
  // The number that was set stays, also where heavy strokes measure otherwise.
  const weight = useMemo(
    () => (measured && has ? { ...measured, ...reached, has } : null),
    [measured, reached, has]
  )

  // Undo takes the preview away and nothing else.
  const shown = useStore((state) => state.outlinePreview)
  const isPending = pending !== null && pending.source === source
  const active =
    isPending && (!pending.preview || pending.preview === shown)
      ? pending
      : null

  const offer = useMemo((): PartOffer | null => {
    if (!now || !weight || !sample) return null
    // How thick a dot or a stroke on its own is depends on where it stands.
    if (now.contours.length > 0 && !(weight.has.x && weight.has.y)) return null
    const spacing = measureSpacing(now.paths)
    const others = sample.filter(({ glyphId }) => glyphId !== glyph.id)
    const usual = spacing && findUsualWeight(others, spacing)
    if (usual) {
      const offered = offerWeight(weight, usual)
      return offered && { ...offered, from: 'font' }
    }
    const chosen = new Set(listPart(now).map(({ id }) => id))
    const rest = measurePartWeight(
      now.paths.filter(({ id, closed }) => closed && !chosen.has(id))
    )
    const offered = rest?.has.x && rest.has.y ? offerWeight(weight, rest) : null
    return offered && { ...offered, from: 'character' }
  }, [glyph.id, now, sample, weight])

  const cancel = useStableCallback(() => {
    clearPreview(pending?.preview)
    setPending(null)
  })

  // Another glyph, master or selection ends what was shown.
  const latest = useRef<OutlinePreview | null>(null)
  useEffect(() => {
    if (!isPending) return
    return () => {
      clearPreview(latest.current)
      setPending(null)
    }
  }, [isPending, source])

  const plan = (
    wanted: WeightTarget,
    findChange: typeof approachWeight = (part, from, target, font) => ({
      target,
      change: changePart(part, from, target, font),
    })
  ): Pending | null => {
    const from = source && (source === now ? weight : measurePart(source))
    if (!source || !from) return null
    // The other direction stays as it was last set.
    const whole = { ...(isDoneHere ? done.target : {}), ...wanted }
    const { fontData } = useStore.getState()
    const { target, change } = findChange(source, from, whole, fontData)
    const { glyphId, layerId, paths } = source
    const preview = change.changed && {
      glyphId,
      layerId,
      paths: replaceChanged(paths, change.changed),
    }
    return { source, target, change, preview }
  }

  const show = useStableCallback((target: WeightTarget) => {
    const next = plan(target)
    latest.current = next?.preview ?? null
    setPending(next)
    useStore.getState().setOutlinePreview(latest.current)
  })

  const apply = (next: Pending | null) => {
    clearPreview(pending?.preview)
    const changed = next?.change.changed
    // What was refused is still told of, next to the weight that is there.
    setPending(changed || !next ? null : { ...next, target: {} })
    if (!next || !now || !weight || !changed) return
    const { glyphId, layerId } = next.source
    const layerNow = readLayerNow(glyphId)
    // Someone else's change came in between.
    if (layerNow?.id !== layerId || layerNow.paths !== now.paths) return
    if (hasMoved(layerNow.paths, changed)) {
      useStore.getState().setPartWeight(glyphId, layerId, changed)
    }
    setDone({
      source: next.source,
      key: keyOfPart(next.source),
      paths: readLayerNow(glyphId)!.paths,
      target: next.target,
      has: weight.has,
      issue: next.change.issue,
    })
  }

  // What is on the canvas now.
  const settle = useStableCallback(() => {
    if (active) apply(active)
  })
  const match = useStableCallback((target: WeightTarget) =>
    apply(plan(target, approachWeight))
  )

  return {
    now,
    weight,
    offer,
    target: active?.target ?? null,
    isPending: active?.preview != null,
    issue: active ? active.change.issue : isDoneHere ? done.issue : null,
    show,
    settle,
    match,
    cancel,
  }
}
