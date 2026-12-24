import { useEffect, useMemo, useRef, useState } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import { readEditedOutline } from '@/features/editor/compare/shownOutline'
import { useLockedPathIds } from '@/features/editor/locks/contourLocks'
import { useLayerSample } from '@/features/editor/partWeight/fontSample'
import { useSamePartWeight } from '@/features/editor/partWeight/samePartWeight'
import {
  approachWeight,
  changePart,
  hasMoved,
  keyOfPart,
  listPart,
  measurePart,
  measureWeight,
  readPart,
  replaceChanged,
  type PartChange,
  type PartIssue,
  type PartSource,
} from '@/features/editor/partWeight/partWeightEdit'
import { useStableCallback } from '@/hooks/useStableCallback'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'
import type { PartWeight } from '@/lib/components/partWeight/readWeight'
import {
  findUsualWeight,
  measureSpacing,
  measureSpread,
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

const listComponentPaths = (glyph: GlyphData | null) => {
  const state = useStore.getState()
  if (!glyph || !state.fontData || !activeLayer(glyph)?.componentRefs.length) {
    return []
  }
  const outline = readEditedOutline(state.fontData, glyph, state)
  return outline?.shapes.slice(1).flat() ?? []
}

const pickKnown = ({ x, y, has }: PartWeight): WeightTarget => ({
  ...(has.x ? { x } : {}),
  ...(has.y ? { y } : {}),
})

const clearPreview = (preview: OutlinePreview | null | undefined) => {
  const state = useStore.getState()
  if (preview && state.outlinePreview === preview) state.setOutlinePreview(null)
}

// The weight of the selected part. It is shown on the canvas while it changes
// and becomes one step to undo when it is set.
export const usePartWeight = (
  glyph: GlyphData | null,
  selectedNodeIds: string[]
) => {
  const [pending, setPending] = useState<Pending | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [matches, setMatches] = useState(0)
  const glyphId = glyph?.id ?? null
  const layer = glyph && activeLayer(glyph)
  const lockedPathIds = useLockedPathIds(glyph)
  const now = useMemo(
    () =>
      glyphId && layer
        ? readPart(glyphId, layer, selectedNodeIds, lockedPathIds)
        : null,
    [glyphId, layer, selectedNodeIds, lockedPathIds]
  )
  const measured = useMemo(() => now && measurePart(now), [now])
  const sample = useLayerSample(glyphId, layer, now !== null)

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
  const isOfPart = pending !== null && pending.source === source
  const active =
    isOfPart && (!pending.preview || pending.preview === shown) ? pending : null

  const others = useMemo(
    () => sample?.filter((other) => other.glyphId !== glyphId) ?? [],
    [glyphId, sample]
  )
  const spread = useMemo(() => measureSpread(others), [others])

  const readSearched = useStableCallback(() =>
    glyph && layer && now ? { glyph, layer, part: listPart(now) } : null
  )
  const samePart = useSamePartWeight(
    now && measured?.has.x && measured.has.y
      ? [keyOfPart(now), measured.x, measured.y].join()
      : null,
    readSearched
  )

  const offer = useMemo((): PartOffer | null => {
    if (!now || !weight || !sample || samePart === undefined) return null
    if (samePart) {
      const offered = offerWeight(weight, samePart, 'font')
      return offered && { ...offered, from: 'font' }
    }
    const composed = listComponentPaths(glyph)
    const spacing = measureSpacing([...now.paths, ...composed])
    const usual = spacing && findUsualWeight(others, spacing)
    if (usual && spread !== null) {
      const offered = offerWeight(weight, usual, 'font', spread)
      return offered && { ...offered, from: 'font' }
    }
    const chosen = new Set(listPart(now).map(({ id }) => id))
    const unchosen = now.paths.filter(({ id }) => !chosen.has(id))
    const rest = measureWeight(
      [...unchosen, ...composed].filter(({ closed }) => closed)
    )
    const offered =
      rest?.has.x && rest.has.y ? offerWeight(weight, rest, 'character') : null
    return offered && { ...offered, from: 'character' }
  }, [glyph, now, others, sample, samePart, spread, weight])

  const cancel = useStableCallback(() => {
    clearPreview(pending?.preview)
    setPending(null)
  })

  // Another glyph, master or selection ends what was shown.
  const latest = useRef<OutlinePreview | null>(null)
  useEffect(() => {
    if (!isOfPart) return
    return () => {
      clearPreview(latest.current)
      setPending(null)
    }
  }, [isOfPart, source])

  const plan = (
    wanted: WeightTarget,
    findChange: typeof approachWeight = (part, from, target, font) => ({
      target,
      change: changePart(part, from, target, font),
    })
  ): Pending | null => {
    const from = source && (source === now ? weight : measurePart(source))
    if (!source || !from) return null
    // The other direction stays as it was last set, or as it was drawn.
    const known = isDoneHere ? done.target : pickKnown(from)
    const whole = { ...known, ...wanted }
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

  const refuse = useStableCallback(() => {
    if (!source) return
    clearPreview(pending?.preview)
    const change = { changed: null, issue: 'tooThin' as const }
    setPending({ source, target: {}, change, preview: null })
  })

  // What is on the canvas now.
  const settle = useStableCallback(() => {
    if (active) apply(active)
  })
  const match = useStableCallback((target: WeightTarget) => {
    const next = plan(target, approachWeight)
    setMatches(matches + 1)
    apply(next)
    return next?.change.issue ?? null
  })

  // Another selection or a match drops what was typed.
  const key = now && `${matches} ${keyOfPart(now)}`
  // The weights of strokes alone are in their own bar.
  const hasFields = now !== null && now.contours.length > 0
  const target = active?.target ?? null
  const isPending = active?.preview != null
  const issue = active ? active.change.issue : isDoneHere ? done.issue : null
  // Stays the same while the part is only moved, as that has to be fast.
  const fields = useMemo(
    () => ({
      key,
      hasFields,
      weight,
      target,
      isPending,
      issue,
      show,
      settle,
      cancel,
      refuse,
    }),
    [
      cancel,
      hasFields,
      isPending,
      issue,
      key,
      refuse,
      settle,
      show,
      target,
      weight,
    ]
  )
  return { fields, weight, offer, match }
}

export type WeightFields = ReturnType<typeof usePartWeight>['fields']
