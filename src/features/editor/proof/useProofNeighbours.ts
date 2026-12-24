import { useEffect, useState } from 'react'
import {
  buildNeighbourPool,
  canChangeNeighbours,
  getProofCharacter,
  isHanCharacter,
  pickNeighbours,
  replaceMissing,
  replaceNeighbour,
  type NeighbourPool,
  type Neighbours,
} from '@/features/editor/proof/proofNeighbours'
import { measureDensities } from '@/features/editor/proof/systemDensity'
import { getGlyphwikiCompositionMap } from '@/lib/glyph/glyphwikiComposition'
import { useStore } from '@/store'

interface Picked extends Neighbours {
  glyphId: string
  pool: NeighbourPool
}

const LATEST_START = 1000
const NO_NEIGHBOURS: string[] = []

// Opening a glyph comes first.
const whenIdle = (run: () => void) => {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: LATEST_START })
    return () => window.cancelIdleCallback(id)
  }
  const id = setTimeout(run, 200)
  return () => clearTimeout(id)
}

const pickFor = async (glyphId: string): Promise<Picked | null> => {
  const character = getProofCharacter(
    useStore.getState().fontData?.glyphs[glyphId] ?? { id: '', name: '' }
  )
  // Without it there are just no neighbours that share a part.
  const compositions = isHanCharacter(character)
    ? await getGlyphwikiCompositionMap().catch(() => null)
    : null
  const glyphs = useStore.getState().fontData?.glyphs
  const glyph = glyphs?.[glyphId]
  if (!glyph) return null
  const pool = buildNeighbourPool(glyph, glyphs, compositions, measureDensities)
  return { glyphId, pool, ...pickNeighbours(pool) }
}

export function useProofNeighbours(glyphId: string) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const isCurrent = picked?.glyphId === glyphId

  useEffect(
    () =>
      useStore.subscribe(({ fontData }, previous) => {
        if (!fontData || fontData.glyphs === previous.fontData?.glyphs) return
        setPicked(
          (current) => current && replaceMissing(current, fontData.glyphs)
        )
      }),
    []
  )

  useEffect(() => {
    if (isCurrent) return
    let isCancelled = false
    const cancel = whenIdle(() => {
      void pickFor(glyphId).then((next) => {
        if (!isCancelled) setPicked(next)
      })
    })
    return () => {
      isCancelled = true
      cancel()
    }
  }, [glyphId, isCurrent])

  const change = (edit: (current: Picked) => Neighbours) => {
    const { fontData } = useStore.getState()
    setPicked((current) =>
      fontData && current?.glyphId === glyphId
        ? replaceMissing({ ...current, ...edit(current) }, fontData.glyphs)
        : current
    )
  }
  return {
    // Those of the glyph before stay until there are new ones.
    neighbourIds: picked?.shown ?? NO_NEIGHBOURS,
    isReady: isCurrent,
    canChange: isCurrent && canChangeNeighbours(picked.pool, picked.shown),
    shuffle: () => change(({ pool, used }) => pickNeighbours(pool, used)),
    replace: (slot: number) =>
      change((current) => replaceNeighbour(current.pool, current, slot)),
  }
}
