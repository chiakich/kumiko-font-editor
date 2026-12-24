import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { activeLayer, type GlyphData } from '@/domain'
import {
  frameOf,
  selectPaths,
} from '@/features/editor/leftPanel/utils/partGlyphs'
import {
  listSelectedPathIds,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import type { LockMenuItem } from '@/features/editor/locks/useLockMenu'
import { findPartsOf } from '@/lib/components/characterParts'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'
import {
  getGlyphwikiCompositionMap,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import { useStore } from '@/store'

type Composition = ReadonlyMap<string, GlyphwikiPartPlacement[]>

const NO_ITEMS: LockMenuItem[] = []

// Only parts that can be told for sure.
export const usePartMenu = (
  glyph: GlyphData | null,
  isOpen: boolean,
  // The contour that was clicked.
  pathId: string | null
): LockMenuItem[] => {
  const { t } = useTranslation()
  const [composition, setComposition] = useState<Composition | null>(null)
  const fontData = useStore((state) => state.fontData)
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const selectedSegment = useStore((state) => state.selectedSegment)
  const lockedPathIds = useLockedPathIds(glyph)
  const character = getGlyphCharacter(glyph)
  const isWanted = isOpen && isCjkCharacter(character)

  useEffect(() => {
    if (!isWanted || composition) return
    let isStale = false
    getGlyphwikiCompositionMap().then(
      (map) => !isStale && setComposition(map),
      () => undefined
    )
    return () => {
      isStale = true
    }
  }, [composition, isWanted])

  return useMemo(() => {
    if (!isWanted || !character || !glyph || !fontData || !composition) {
      return NO_ITEMS
    }
    const { paths, metrics } = activeLayer(glyph)
    const wanted = pathId
      ? [pathId]
      : listSelectedPathIds({ selectedNodeIds, selectedSegment })
    return findPartsOf(
      paths.filter(({ id }) => wanted.includes(id)),
      paths,
      character,
      composition,
      frameOf(fontData, metrics.width)
    )
      .filter((part) => !part.paths.some(({ id }) => lockedPathIds.has(id)))
      .map((part, depth) => ({
        id: `part-${depth}`,
        label: t('editor.shapes.selectPart', { part: part.char }),
        run: () =>
          selectPaths(
            glyph.id,
            part.paths.map(({ id }) => id)
          ),
      }))
  }, [
    character,
    composition,
    fontData,
    glyph,
    isWanted,
    lockedPathIds,
    pathId,
    selectedNodeIds,
    selectedSegment,
    t,
  ])
}
