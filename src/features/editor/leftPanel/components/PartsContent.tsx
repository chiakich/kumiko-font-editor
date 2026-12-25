import { Stack, Text } from '@chakra-ui/react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ListRange } from 'react-virtuoso'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import type { GlyphData } from '@/domain'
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
import { PartFormSection } from '@/features/editor/leftPanel/components/PartFormSection'
import {
  WholeCharacterSection,
  type WholeShown,
} from '@/features/editor/leftPanel/components/WholeCharacterSection'
import { useGlyphReferenceSearch } from '@/features/editor/leftPanel/hooks/useGlyphReferenceSearch'
import { usePartDatasets } from '@/features/editor/leftPanel/hooks/usePartDatasets'
import { useSteadyHeight } from '@/features/editor/leftPanel/hooks/useSteadyHeight'
import { RowButton } from '@/features/editor/windows/FoldedRow'
import { useWindowStore } from '@/features/editor/windows/windowStore'
import { useStableCallback } from '@/hooks/useStableCallback'
import { canonicalizeComponent } from '@/lib/glyph/glyphwikiVariants'

interface PartsContentProps {
  glyphMap: Record<string, GlyphData>
  glyphs: GlyphData[]
  selectedGlyph: GlyphData | null
  // The search goes on while it is not, for the character to compare with.
  isShown: boolean
}

export const PartsContent = memo(function PartsContent({
  glyphMap,
  glyphs,
  selectedGlyph,
  isShown,
}: PartsContentProps) {
  const { t } = useTranslation()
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

  const missing = useWindowStore((state) => state.missing)
  const variantMap = usePartDatasets()?.variantMap
  const canon = (value: string) =>
    variantMap ? canonicalizeComponent(variantMap, value) : value
  const isMissing = (value: string | null) =>
    value !== null && missing.some(({ form }) => canon(form) === canon(value))
  // One of the names of a part stands for all, such as 月 for ⺼ and ⺝.
  const missingComponents = searchState.components.filter((value, _, all) => {
    const names = all.filter((other) => canon(other) === canon(value))
    const name =
      names.find((other) => other === component) ??
      names.find((other) => missing.some(({ form }) => form === other)) ??
      names[0]
    return value === name && isMissing(value)
  })
  // A part of a missing one may leave the rest of that to be put in.
  const next = isMissing(component)
    ? (missingComponents.find((value) => value !== component) ?? null)
    : null

  // What is still to be put in comes before what is there.
  const goToMissing = useStableCallback(() => {
    if (missingComponents[0] && !isMissing(component)) {
      setSelectedComponent(missingComponents[0])
    }
  })
  const missingKey = missingComponents.join('')
  useEffect(goToMissing, [goToMissing, missing, missingKey])

  const [picked, setPicked] = useState<string | null>(null)
  const goToSmaller = useStableCallback((forms: string[]) => {
    if (component === picked) return
    const smaller = forms
      .map((form) =>
        searchState.components.find((value) => canon(value) === canon(form))
      )
      .find((value) => value !== undefined)
    if (smaller) setSelectedComponent(smaller)
  })

  const [isListOpen, setIsListOpen] = useState(false)
  const isListShown = isListOpen || !isCjkGlyph
  const [isSearching, setIsSearching] = useState(false)
  const [wholeShown, setWholeShown] = useState<WholeShown>(null)
  const { ref, minH } = useSteadyHeight(
    wholeShown ? wholeShown === 'searching' : loading || isSearching,
    isShown && !isListShown,
    wholeShown === null
  )
  if (!isShown) return null

  return (
    <Stack ref={ref} gap={3} minH={{ lg: minH }}>
      {!selectedGlyph ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.selectGlyphFirst')}
        </Text>
      ) : null}
      <WholeCharacterSection
        key={selectedGlyph?.id}
        glyphId={selectedGlyph?.id ?? null}
        isWanted={isCjkGlyph}
        onChange={setWholeShown}
      >
        {isCjkGlyph && selectedGlyph ? (
          <>
            <ComponentSearchSection
              components={searchState.components}
              loading={loading}
              selectedComponent={component}
              partBoxesByComponent={partBoxesByComponent ?? undefined}
              isMissing={(value) => missingComponents.includes(value)}
              onSelectComponent={(value) => {
                setPicked(value)
                setSelectedComponent(value)
              }}
            />
            <PartFormSection
              key={component}
              component={component}
              glyph={selectedGlyph}
              missing={missing}
              next={next}
              onSmaller={goToSmaller}
              onSearch={setIsSearching}
            />
            <RowButton
              label={
                component
                  ? t('editor.parts.withPart', { part: component })
                  : t('editor.parts.related')
              }
              state={{ text: resultGlyphs.length.toLocaleString() }}
              isOpen={isListOpen}
              onClick={() => setIsListOpen(!isListOpen)}
            />
          </>
        ) : null}
        {isListShown ? (
          <>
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
          </>
        ) : null}
      </WholeCharacterSection>
      {searchState.error ? (
        <Text fontSize="xs" color="dangerText">
          {searchState.error}
        </Text>
      ) : null}
    </Stack>
  )
})
