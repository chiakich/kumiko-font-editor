import { Flex, Text } from '@chakra-ui/react'
import { memo, useEffect, useMemo, useState } from 'react'
import type { GlyphData } from '@/domain'
import {
  getGlyphComponentGlyphIds,
  isGlyphGeometryLoaded,
} from '@/domain/glyphGeometryState'
import { GlyphPreviewArtwork } from '@/features/common/glyphPreview/GlyphPreview'
import { loadGlyphOutlines } from '@/features/common/glyphPreview/loadGlyphOutlines'
import {
  buildGlyphPreviewData,
  getGlyphDisplayCharacter,
} from '@/lib/glyph/glyphOverview'
import { getCharacterFont } from '@/design/typography'
import { useStore } from '@/store'

type FindGlyph = (glyphId: string) => GlyphData | undefined

const collectWithComponents = (glyphId: string, findGlyph: FindGlyph) => {
  const glyphs: Record<string, GlyphData> = {}
  let isLoaded = true
  const visit = (id: string) => {
    const glyph = glyphs[id] ? undefined : findGlyph(id)
    if (!glyph) {
      return
    }
    glyphs[id] = glyph
    isLoaded &&= isGlyphGeometryLoaded(glyph)
    getGlyphComponentGlyphIds(glyph).forEach(visit)
  }
  visit(glyphId)
  return { glyphs, isLoaded }
}

// Draws a glyph whether or not its outlines are in memory.
export const GlyphArtwork = memo(function GlyphArtwork({
  glyph,
  glyphMap,
}: {
  glyph: GlyphData
  glyphMap: Record<string, GlyphData>
}) {
  const projectId = useStore((state) => state.projectId)
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const [saved, setSaved] = useState<ReadonlyMap<string, GlyphData> | null>(
    null
  )
  const { glyphs, isLoaded } = useMemo(
    () =>
      collectWithComponents(glyph.id, (id) => {
        const current = id === glyph.id ? glyph : glyphMap[id]
        return isGlyphGeometryLoaded(current)
          ? current
          : (saved?.get(id) ?? current)
      }),
    [glyph, glyphMap, saved]
  )

  useEffect(() => {
    if (isLoaded || !projectId) {
      return
    }
    let isCurrent = true
    loadGlyphOutlines(projectId, glyph.id).then(
      (outlines) => {
        if (isCurrent) {
          setSaved(outlines)
        }
      },
      (error: unknown) => console.warn('Unable to load glyph outlines.', error)
    )
    return () => {
      isCurrent = false
    }
  }, [glyph, isLoaded, projectId])

  const preview = useMemo(
    () =>
      isLoaded
        ? buildGlyphPreviewData(
            glyphs[glyph.id]!,
            glyphs,
            unitsPerEm,
            activeMasterId,
            { useCache: false }
          )
        : null,
    [activeMasterId, glyph.id, glyphs, isLoaded, unitsPerEm]
  )

  if (preview?.shapes.length) {
    return <GlyphPreviewArtwork glyph={glyph} preview={preview} />
  }
  const character = getGlyphDisplayCharacter(glyph) ?? ''
  return (
    <Flex w="100%" h="100%" align="center" justify="center" overflow="hidden">
      <Text
        color="haze"
        fontFamily={getCharacterFont(character)}
        fontWeight="900"
        lineHeight={1}
        lineClamp={1}
      >
        {character}
      </Text>
    </Flex>
  )
})
