import { HStack, Stack, Text, VStack, Separator } from '@chakra-ui/react'
import { memo, useCallback, useEffect, useRef } from 'react'
import type { ListRange } from 'react-virtuoso'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import type { GlyphData } from '@/domain'
import { CompareButton } from '@/features/editor/compare/CompareButton'
import {
  compareWith,
  forgetCompared,
  offerCharacters,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import { useStore } from '@/store'
import { ComponentSearchSection } from '@/features/editor/leftPanel/components/ComponentSearchSection'
import { GlyphPreviewCard } from '@/features/editor/leftPanel/components/GlyphPreviewCard'
import { GlyphPreviewStrip } from '@/features/editor/leftPanel/components/GlyphPreviewStrip'
import { getPreviewGlyphMap } from '@/features/editor/leftPanel/utils/previewGlyphMap'
import { LeftPanelHeader } from '@/features/editor/leftPanel/components/LeftPanelHeader'
import { PartFormSection } from '@/features/editor/leftPanel/components/PartFormSection'
import { useGlyphReferenceSearch } from '@/features/editor/leftPanel/hooks/useGlyphReferenceSearch'

interface LeftPanelContentProps {
  glyphMap: Record<string, GlyphData>
  glyphs: GlyphData[]
  selectedGlyph: GlyphData | null
}

export const LeftPanelContent = memo(function LeftPanelContent({
  glyphMap,
  glyphs,
  selectedGlyph,
}: LeftPanelContentProps) {
  const projectId = useStore((state) => state.projectId)
  const hydrateGlyphGeometry = useStore((state) => state.hydrateGlyphGeometry)
  const setEditorReferenceGlyphIds = useStore(
    (state) => state.setEditorReferenceGlyphIds
  )
  const loadingRef = useRef(new Map<string, Promise<GlyphData[]>>())
  const visibleReferenceGlyphIdsRef = useRef<string[]>([])

  const {
    isCjkGlyph,
    loading,
    previewGlyph: suggestedGlyph,
    resultGlyphs,
    searchState,
    selectedComponent,
    partBoxesByComponent,
    setPreviewGlyphId,
    setSelectedComponent,
  } = useGlyphReferenceSearch({
    glyphs,
    glyphMap,
    selectedGlyph,
  })

  // The one on the canvas is the one to take parts from.
  const comparedId = useCompareStore((state) =>
    state.isOpen ? state.glyphId : null
  )
  const previewGlyph =
    resultGlyphs.find((glyph) => glyph.id === comparedId) ?? suggestedGlyph
  const component = selectedComponent ?? searchState.activeComponent
  useEffect(() => {
    if (selectedGlyph) {
      offerCharacters({
        glyphId: selectedGlyph.id,
        component,
        previewId: suggestedGlyph?.id ?? null,
        glyphIds: resultGlyphs.map((glyph) => glyph.id),
      })
    }
  }, [component, resultGlyphs, selectedGlyph, suggestedGlyph])

  const handlePreviewChange = useCallback(
    (glyphId: string) => {
      setPreviewGlyphId(glyphId)
      if (useCompareStore.getState().isOpen) compareWith(glyphId)
      else forgetCompared()
    },
    [setPreviewGlyphId]
  )

  const loadGeometry = useCallback(
    (glyphIds: string[]) => {
      if (!projectId) return
      const currentGlyphs = useStore.getState().fontData?.glyphs ?? {}
      const missing = glyphIds
        .filter((id) => {
          const g = currentGlyphs[id]
          return g && !isGlyphGeometryLoaded(g)
        })
        .filter((id) => !loadingRef.current.has(id))
      if (missing.length === 0) return
      const loadedGlyphIds = Object.values(currentGlyphs)
        .filter(isGlyphGeometryLoaded)
        .map((g) => g.id)
      const loadPromise = loadProjectGlyphGeometryClosure(projectId, missing, {
        loadedGlyphIds,
      }).finally(() => {
        for (const id of missing) loadingRef.current.delete(id)
      })
      for (const id of missing) loadingRef.current.set(id, loadPromise)
      void loadPromise.then((loaded) => {
        if (useStore.getState().projectId === projectId) {
          hydrateGlyphGeometry(loaded, { geometryOnly: true })
        }
      })
    },
    [projectId, hydrateGlyphGeometry]
  )

  const handleStripRangeChange = useCallback(
    (range: ListRange) => {
      const ids = resultGlyphs
        .slice(range.startIndex, range.endIndex + 1)
        .map((g) => g.id)
      visibleReferenceGlyphIdsRef.current = ids
      setEditorReferenceGlyphIds(previewGlyph ? [previewGlyph.id, ...ids] : ids)
      loadGeometry(ids)
    },
    [loadGeometry, previewGlyph, resultGlyphs, setEditorReferenceGlyphIds]
  )

  useEffect(() => {
    const ids = previewGlyph
      ? [previewGlyph.id, ...visibleReferenceGlyphIdsRef.current]
      : visibleReferenceGlyphIdsRef.current
    setEditorReferenceGlyphIds(ids)
    if (previewGlyph) loadGeometry([previewGlyph.id])
  }, [previewGlyph, loadGeometry, setEditorReferenceGlyphIds])

  useEffect(
    () => () => {
      setEditorReferenceGlyphIds([])
    },
    [setEditorReferenceGlyphIds]
  )

  return (
    <>
      <VStack align="stretch" gap={3} mb={4} flexShrink={0}>
        <LeftPanelHeader
          hasSelectedGlyph={Boolean(selectedGlyph)}
          isCjkGlyph={isCjkGlyph}
        />

        {isCjkGlyph && selectedGlyph ? (
          <ComponentSearchSection
            components={searchState.components}
            loading={loading}
            selectedComponent={selectedComponent ?? searchState.activeComponent}
            partBoxesByComponent={partBoxesByComponent ?? undefined}
            onSelectComponent={setSelectedComponent}
          />
        ) : null}
        {isCjkGlyph && selectedGlyph ? (
          <PartFormSection
            key={selectedComponent ?? searchState.activeComponent}
            component={selectedComponent ?? searchState.activeComponent}
            glyph={selectedGlyph}
          />
        ) : null}

        <HStack justify="space-between" align="center">
          <Text fontSize="sm" color="mutedForeground" fontFamily="mono">
            {isCjkGlyph ? '含此部件的字符' : '相關字符'}{' '}
            {resultGlyphs.length.toLocaleString()}
          </Text>
          {selectedGlyph ? <CompareButton /> : null}
        </HStack>
      </VStack>
      <Separator mb={4} flexShrink={0} borderColor="haze" opacity={0.55} />
      <Stack flex="1 0 auto" gap={3}>
        <GlyphPreviewStrip
          glyphMap={glyphMap}
          previewGlyphId={previewGlyph?.id ?? null}
          resultGlyphs={resultGlyphs}
          onPreviewGlyphChange={handlePreviewChange}
          onRangeChange={handleStripRangeChange}
        />

        <GlyphPreviewCard
          glyph={previewGlyph}
          glyphMap={getPreviewGlyphMap(previewGlyph, glyphMap)}
        />
      </Stack>
      {searchState.error ? (
        <Text mt={3} fontSize="sm" color="destructive">
          {searchState.error}
        </Text>
      ) : null}
    </>
  )
})
