import { useCallback, useRef } from 'react'
import type { GlyphData } from '@/domain'
import {
  collectOverviewGeometryClosure,
  collectUnloadedOverviewGeometryGlyphIds,
} from '@/features/fontOverview/utils/overviewGeometryWindow'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { getGlyphMapIndex } from '@/store/glyphMapIndex'

export interface LoadGlyphGeometryOptions {
  maxLoadedGlyphs?: number
  shouldHydrate?: () => boolean
}

export type LoadGlyphGeometry = (
  glyphIds: string[],
  options?: LoadGlyphGeometryOptions
) => Promise<void>

export function useGlyphGeometryLoader(): LoadGlyphGeometry {
  const hydrateGlyphGeometry = useStore((state) => state.hydrateGlyphGeometry)
  const loadingGlyphGeometryPromisesRef = useRef(
    new Map<string, Promise<GlyphData[]>>()
  )

  return useCallback(
    async (glyphIds: string[], options: LoadGlyphGeometryOptions = {}) => {
      const currentState = useStore.getState()
      const currentProjectId = currentState.projectId
      const currentGlyphMap = currentState.fontData?.glyphs
      if (!currentProjectId || !currentGlyphMap) {
        return
      }
      const pendingLoads: Promise<GlyphData[]>[] = []
      const missingGlyphIds = collectUnloadedOverviewGeometryGlyphIds(
        [...new Set(glyphIds)],
        currentGlyphMap
      ).filter((glyphId) => {
        const pendingLoad = loadingGlyphGeometryPromisesRef.current.get(glyphId)
        if (pendingLoad) {
          pendingLoads.push(pendingLoad)
          return false
        }
        return true
      })
      const loadPromises = [...new Set(pendingLoads)]

      if (missingGlyphIds.length > 0) {
        const loadPromise = (async () => {
          const latestState = useStore.getState()
          const latestGlyphMap =
            latestState.projectId === currentProjectId
              ? (latestState.fontData?.glyphs ?? {})
              : {}
          const { loadedIds } = getGlyphMapIndex(latestGlyphMap)
          return loadProjectGlyphGeometryClosure(
            currentProjectId,
            missingGlyphIds,
            { loadedGlyphIds: loadedIds }
          )
        })().finally(() => {
          for (const glyphId of missingGlyphIds) {
            loadingGlyphGeometryPromisesRef.current.delete(glyphId)
          }
        })
        for (const glyphId of missingGlyphIds) {
          loadingGlyphGeometryPromisesRef.current.set(glyphId, loadPromise)
        }
        loadPromises.push(loadPromise)
      }

      if (loadPromises.length === 0) {
        return
      }

      const loadedGlyphs = (await Promise.all(loadPromises)).flat()
      const { projectId, fontData } = useStore.getState()
      if (projectId !== currentProjectId) {
        return
      }
      if (options.shouldHydrate && !options.shouldHydrate()) {
        return
      }
      const loadedById = new Map(loadedGlyphs.map((glyph) => [glyph.id, glyph]))
      hydrateGlyphGeometry(loadedGlyphs, {
        geometryOnly: true,
        // Evicting a glyph that is still wanted would load it again, forever.
        keepGlyphIds: collectOverviewGeometryClosure(
          glyphIds,
          (id) => loadedById.get(id) ?? fontData?.glyphs[id]
        ),
        maxLoadedGlyphs: options.maxLoadedGlyphs,
      })
    },
    [hydrateGlyphGeometry]
  )
}
