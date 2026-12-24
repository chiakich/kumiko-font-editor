import { useEffect, useMemo, useState } from 'react'
import type { GlyphData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import {
  changeCornerSettings,
  useCornerSettings,
} from '@/features/common/corners/cornerSettings'
import {
  LEAST_RADIUS,
  readOffer,
  readSourceCorners,
  roundSource,
  toOutlineEdit,
  type CornerResult,
  type CornerSource,
} from '@/features/common/corners/cornerRounding'
import {
  masterKeyOf,
  useFontCorners,
} from '@/features/common/corners/fontCorners'
import { useStableCallback } from '@/hooks/useStableCallback'
import type { CurveSelection } from '@/lib/curves/editGlyphCurves'
import { useStore } from '@/store'

interface Pending {
  radius: number
  result: CornerResult
}

const isSameSelection = (one: CurveSelection, nodeIds: string[]) =>
  one.segment === null &&
  one.nodeIds.length === nodeIds.length &&
  one.nodeIds.every((id) => nodeIds.includes(id))

const listLocked = (selection: CurveSelection | null) =>
  [...(selection?.lockedPathIds ?? [])].join()

const readPathsNow = (glyphId: string) =>
  Object.fromEntries(
    Object.values(
      useStore.getState().fontData?.glyphs[glyphId]?.layers ?? {}
    ).map(({ id, paths }) => [id, paths])
  )

// For the glyph in the editor. A value is shown on the canvas while it changes
// and becomes one step to undo when it is set.
export const useCornerRounding = (
  glyph: GlyphData,
  selection: CurveSelection,
  isReadOnly: boolean
) => {
  const projectId = useStore((state) => state.projectId)
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm) ?? 1000
  const outlineType = useStore((state) => state.fontData?.settings?.outlineType)
  const applyOutlineEdits = useStore((state) => state.applyOutlineEdits)
  const setOutlinePreview = useStore((state) => state.setOutlinePreview)
  const fonts = useFontCorners()
  const settings = useCornerSettings(projectId)
  const [done, setDone] = useState<CornerResult | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const layer = getGlyphLayer(glyph, null)
  const offer = readOffer(
    fonts,
    settings,
    layer && masterKeyOf(layer),
    unitsPerEm
  )
  const { limit, roundsInner } = offer

  // As long as nothing else changed, the next radius starts from the outline
  // that the last one started from.
  const isDoneHere =
    done !== null &&
    layer !== null &&
    done.source.glyph.id === glyph.id &&
    done.source.layer.id === layer.id &&
    // Another master that changed may fit now, or no longer.
    Object.entries(glyph.layers ?? {}).every(
      ([id, { paths }]) =>
        paths === (done.paths[id] ?? done.source.glyph.layers?.[id]?.paths)
    ) &&
    isSameSelection(selection, done.nodeIds) &&
    listLocked(selection) === listLocked(done.source.selection)
  const source = useMemo<CornerSource | null>(
    () =>
      isDoneHere ? done.source : layer ? { glyph, layer, selection } : null,
    [done, glyph, isDoneHere, layer, selection]
  )
  const corners = useMemo(
    () => source && readSourceCorners(source, limit, unitsPerEm),
    [limit, source, unitsPerEm]
  )
  // Undo takes the preview away and nothing else.
  const isShown = useStore((state) => state.outlinePreview !== null)
  const active =
    isShown && pending && pending.result.source === source ? pending : null

  const cancel = useStableCallback(() => {
    setPending(null)
    setOutlinePreview(null)
  })

  // Another glyph, master or selection ends what was shown.
  useEffect(() => () => setOutlinePreview(null), [setOutlinePreview, source])

  const round = (radius: number, inner = roundsInner) =>
    source &&
    corners &&
    roundSource(source, corners, {
      radius,
      roundsInner: inner,
      fonts,
      outlineType,
    })

  const show = useStableCallback((radius: number) => {
    const result = isReadOnly ? null : round(radius)
    if (!result || !source) return
    setPending({ radius, result })
    setOutlinePreview({
      glyphId: glyph.id,
      layerId: source.layer.id,
      paths: result.paths[source.layer.id]!,
    })
  })

  const apply = (result: CornerResult | null) => {
    setPending(null)
    if (!result || isReadOnly) return
    const edit = toOutlineEdit(result, glyph)
    if (edit) {
      const isScoped = Boolean(corners?.isSelection)
      // Without a selection the next radius is for the whole glyph again.
      const nodeIds = isScoped ? result.nodeIds : []
      applyOutlineEdits([edit], nodeIds)
      // The source may have been sharp, unlike what was there until now.
      const cornerCount = Math.max(
        result.edit.corners,
        result.isSharp && isDoneHere ? done.edit.corners : 0
      )
      setDone({
        ...result,
        paths: readPathsNow(glyph.id),
        nodeIds,
        edit: { ...result.edit, corners: cornerCount },
      })
    } else if (!isDoneHere) {
      setDone({ ...result, paths: readPathsNow(glyph.id) })
    }
    setOutlinePreview(null)
  }

  const remember = (radius: number) => {
    if (radius >= LEAST_RADIUS && layer) {
      changeCornerSettings(projectId, { radius, masterKey: masterKeyOf(layer) })
    }
  }

  // What is on the canvas, so that the points stay the ones that were shown.
  const settle = useStableCallback(() => {
    if (!active) return
    remember(active.radius)
    apply(active.result)
  })
  const set = useStableCallback((radius: number) => {
    remember(radius)
    apply(active?.radius === radius ? active.result : round(radius))
  })
  const sharpen = useStableCallback(() => apply(round(0)))
  const setRoundsInner = useStableCallback((value: boolean) => {
    changeCornerSettings(projectId, { roundsInner: value })
    if (isDoneHere && !done.isSharp && done.edit.corners > 0) {
      apply(round(active?.radius ?? offer.radius, value))
    }
  })

  return {
    fonts,
    offer,
    layer,
    corners,
    radius: active?.radius ?? offer.radius,
    isPending: active !== null,
    outcome: active?.result ?? (isDoneHere ? done : null),
    show,
    settle,
    set,
    cancel,
    sharpen,
    setRoundsInner,
  }
}
