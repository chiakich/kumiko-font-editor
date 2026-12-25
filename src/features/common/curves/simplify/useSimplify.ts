import { useEffect, useRef, useState } from 'react'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { listOtherMasters } from '@/font/fittingLayers'
import { toOutlineEdit } from '@/features/common/curves/simplify/outlineEdit'
import {
  isWorthIt,
  LEAST_GAIN,
  MOST_LEVEL,
  toTolerance,
  USUAL_LEVEL,
} from '@/features/common/curves/simplify/simplifyLevel'
import { useStableCallback } from '@/hooks/useStableCallback'
import { keepExisting, type CurveSelection } from '@/lib/curves/editGlyphCurves'
import {
  readGlyphSimplifier,
  type GlyphSimplifier,
  type SimplifiedGlyph,
} from '@/lib/curves/simplify/simplifyGlyph'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { useStore } from '@/store'
import type { OutlinePreview } from '@/store/types'

export type MastersNote = 'together' | 'unlike' | 'onlyHere' | null

interface Session {
  glyph: GlyphData
  layer: GlyphLayerData
  simplifier: GlyphSimplifier
  masters: MastersNote
  otherLayers: number
  level: number
  result: SimplifiedGlyph | null
  preview: OutlinePreview
}

export type Refusal = 'nothing' | 'mastersDiffer' | 'stairs'

const readMasters = (
  glyph: GlyphData,
  layer: GlyphLayerData,
  { layers }: GlyphSimplifier
): MastersNote => {
  const { fontData } = useStore.getState()
  const others = fontData ? listOtherMasters(fontData, glyph, layer) : []
  const left = others.filter((other) => !layers.includes(other))
  if (left.length > 0) return getKeepsMastersAlike() ? 'unlike' : 'onlyHere'
  return layers.length > 1 ? 'together' : null
}

const canGain = ({ simplify }: GlyphSimplifier) =>
  isWorthIt(simplify(toTolerance(MOST_LEVEL)), LEAST_GAIN)

// The fewer points are only shown until they are accepted. What it is about is
// settled when it opens, so that one may look around with the hand tool.
export const useSimplify = (
  glyphId: string | null,
  selection: CurveSelection | undefined
) => {
  const [session, setShownSession] = useState<Session | null>(null)
  // What is shown now, also before the panel is drawn again.
  const sessionRef = useRef<Session | null>(null)
  const setSession = (next: Session | null) => {
    sessionRef.current = next
    setShownSession(next)
  }
  const layerNow = useStore((state) =>
    session
      ? getGlyphLayer(state.fontData?.glyphs[session.glyph.id], null)
      : null
  )
  const shown = useStore((state) => state.outlinePreview)
  const isOpen =
    session !== null &&
    session.glyph.id === glyphId &&
    // An edit, an undo or another preview ends it.
    layerNow === session.layer &&
    shown === session.preview

  const close = useStableCallback(() => {
    const state = useStore.getState()
    const now = sessionRef.current
    if (now && state.outlinePreview === now.preview) {
      state.setOutlinePreview(null)
    }
    setSession(null)
  })

  const makePreview = (
    { id }: GlyphData,
    layer: GlyphLayerData,
    result: SimplifiedGlyph | null
  ): OutlinePreview => ({
    glyphId: id,
    layerId: layer.id,
    paths: result?.paths[layer.id] ?? layer.paths,
    isBeforeShown: true,
  })

  // Tells why when there is nothing to choose from.
  const open = (): Refusal | null => {
    const { fontData, setOutlinePreview } = useStore.getState()
    const glyph = fontData?.glyphs[glyphId ?? '']
    const layer = getGlyphLayer(glyph, null)
    if (!fontData || !glyph || !layer) return 'nothing'
    const read = (isForAllMasters: boolean) =>
      readGlyphSimplifier(glyph, layer, selection ?? null, {
        unitsPerEm: fontData.unitsPerEm ?? 1000,
        fallbackKind: pickOutlineKind(layer.paths, fontData),
        isForAllMasters,
      })
    const simplifier = read(getKeepsMastersAlike())
    if (!canGain(simplifier)) {
      if (simplifier.layers.length > 1 && canGain(read(false))) {
        return 'mastersDiffer'
      }
      return simplifier.hasStairs() ? 'stairs' : 'nothing'
    }
    const result = simplifier.simplify(toTolerance(USUAL_LEVEL))
    const preview = makePreview(glyph, layer, result)
    setSession({
      glyph,
      layer,
      simplifier,
      masters: readMasters(glyph, layer, simplifier),
      otherLayers: simplifier.layers.length - 1,
      level: USUAL_LEVEL,
      result,
      preview,
    })
    setOutlinePreview(preview)
    return null
  }

  const readOpen = () => {
    const { fontData, outlinePreview } = useStore.getState()
    const now = sessionRef.current
    return now &&
      outlinePreview === now.preview &&
      getGlyphLayer(fontData?.glyphs[now.glyph.id], null) === now.layer
      ? now
      : null
  }

  const setLevel = useStableCallback((level: number) => {
    const now = readOpen()
    if (!now || level === now.level) return
    const { glyph, layer, simplifier } = now
    const result = simplifier.simplify(toTolerance(level))
    const preview = makePreview(glyph, layer, result)
    setSession({ ...now, level, result, preview })
    useStore.getState().setOutlinePreview(preview)
  })

  const accept = (): SimplifiedGlyph | null => {
    const now = readOpen()
    if (!now?.result) return null
    const { glyph, layer, result } = now
    const { applyOutlineEdits, selectedNodeIds } = useStore.getState()
    const { nodeIds } = keepExisting(
      { nodeIds: selectedNodeIds, segment: null },
      result.paths[layer.id]!
    )
    const changed = applyOutlineEdits(
      [toOutlineEdit(glyph, result.paths)],
      nodeIds
    )
    close()
    return changed.length > 0 ? result : null
  }

  useEffect(() => {
    if (session && !isOpen) close()
  }, [close, isOpen, session])
  // The window may close, or its row be folded.
  useEffect(() => () => close(), [close])

  return {
    session: isOpen ? session : null,
    open,
    setLevel,
    accept,
    close,
  }
}

export type SimplifyModel = ReturnType<typeof useSimplify>
