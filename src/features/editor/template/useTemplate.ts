import { useEffect, useRef, useState, type RefObject } from 'react'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { useUnfinished } from '@/features/common/unfinished/unfinishedStore'
import { useTemplateStore } from '@/features/editor/template/templateStore'
import type { SceneController } from '@/features/editor/tools'
import { useTracingImageStore } from '@/features/editor/tracingImage/tracingImageStore'
import { isKnownBlankGlyph } from '@/lib/glyph/glyphBlankness'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { useStore } from '@/store'

// No font but the one that is made knows these.
const PRIVATE = /\p{Co}/u

const isBlank = ({ paths, componentRefs }: GlyphLayerData) =>
  paths.length === 0 && componentRefs.length === 0

// What was seen of a character since it was opened.
interface Opened {
  glyphId: string | null
  // The layers that are drawn from nothing.
  blank: Set<string>
  // The others, also as they were before their drawing was taken away.
  finished: WeakSet<GlyphLayerData>
}

const open = (glyphId: string | null): Opened => ({
  glyphId,
  blank: new Set(),
  finished: new WeakSet(),
})

// Undo gives back the layer itself.
const isDrawnFromNothing = (
  { blank, finished }: Opened,
  layer: GlyphLayerData,
  isUnfinished: boolean
) => {
  if (isUnfinished || isBlank(layer)) blank.add(layer.id)
  else if (!blank.has(layer.id)) finished.add(layer)
  return isUnfinished || (blank.has(layer.id) && !finished.has(layer))
}

// Shows the character while it is drawn from nothing, until another one is
// opened.
export const useTemplate = ({
  glyph,
  layerId,
  isReadOnly,
  isComparing,
  sceneControllerRef,
}: {
  glyph: GlyphData | null
  layerId: string | null
  isReadOnly: boolean
  isComparing: boolean
  sceneControllerRef: RefObject<SceneController | null>
}) => {
  const layer = glyph?.layers?.[layerId ?? ''] ?? null
  const glyphId = glyph?.id ?? null
  const key = layer && !isReadOnly ? `${glyphId}/${layer.id}` : null
  const isUnfinished = Boolean(
    useUnfinished()
      .get(glyphId ?? '')
      ?.some(({ layerId: id }) => id === layer?.id)
  )
  const openedRef = useRef(open(null))
  const [fromNothing, setFromNothing] = useState<string | null>(null)
  useEffect(() => {
    if (openedRef.current.glyphId !== glyphId) openedRef.current = open(glyphId)
    if (!key || !layer) return
    setFromNothing(
      isDrawnFromNothing(openedRef.current, layer, isUnfinished) ? key : null
    )
  }, [glyphId, isUnfinished, key, layer])

  const hasFont = useStore((state) => state.referenceFontName !== null)
  const isFontVisible = useStore((state) => state.referenceFontVisible)
  const isOff = useTemplateStore((state) => state.isOff)
  const isAskedFor = useTemplateStore(
    (state) => glyphId !== null && state.askedFor === glyphId
  )
  const isTracing = useTracingImageStore(
    (state) => state.record !== null && state.isVisible
  )

  const isWholePreviewed = useStore((state) =>
    Boolean(state.partReplacementPreview?.isWhole)
  )

  const character = getGlyphUnicodeChar(glyph ?? undefined)
  const isKnown = Boolean(character) && !PRIVATE.test(character!)
  const isEmpty = layer !== null && isBlank(layer)
  const canShow =
    glyph !== null &&
    layer !== null &&
    !isReadOnly &&
    !isKnownBlankGlyph(glyph) &&
    // Without a character it is only the name of the glyph.
    (isKnown || isEmpty)
  const isWanted = (isEmpty || fromNothing === key) && !isTracing
  const isShown =
    canShow &&
    !isComparing &&
    (hasFont ? isFontVisible && isWanted : !isOff && (isWanted || isAskedFor))

  useEffect(() => {
    useTemplateStore.setState({ canShow, isShown })
  }, [canShow, isShown])
  useEffect(() => {
    // Only behind the one it was asked for.
    useTemplateStore.setState({ askedFor: null })
    return () => useTemplateStore.setState({ askedFor: null })
  }, [glyphId])
  useEffect(
    () => () => useTemplateStore.setState({ canShow: false, isShown: false }),
    []
  )
  useEffect(() => {
    const controller = sceneControllerRef.current
    if (!controller) return
    controller.sceneModel.template = isShown
      ? { isFaint: !isEmpty || isWholePreviewed }
      : undefined
    controller.canvasController.requestUpdate()
  }, [isEmpty, isShown, isWholePreviewed, sceneControllerRef])
}
