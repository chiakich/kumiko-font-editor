import { packPaths } from '@/font/packPaths'
import { useEffect, useMemo, useState, type RefObject } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { GlyphData, PathData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  isComparedBehind,
  leaveDeleted,
  leaveOtherProject,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import {
  listDrawnGlyphs,
  readComparedOutline,
  readEditedOutline,
} from '@/features/editor/compare/shownOutline'
import { frameOf } from '@/features/editor/leftPanel/utils/partGlyphs'
import type { SceneController } from '@/features/editor/tools'
import { alignSharedPart, findSharedPart } from '@/lib/components/sharedPart'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import {
  getGlyphwikiCompositionMap,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import {
  canonicalizeComponent,
  getGlyphwikiVariantMap,
} from '@/lib/glyph/glyphwikiVariants'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

const NO_GLYPHS: GlyphData[] = []

interface PartData {
  compositionMap: Map<string, GlyphwikiPartPlacement[]>
  toCanonical: (character: string) => string
}

const usePartData = (isNeeded: boolean) => {
  const [data, setData] = useState<PartData | null>(null)
  const isMissing = isNeeded && !data
  useEffect(() => {
    if (!isMissing) return
    let isCancelled = false
    void Promise.all([
      getGlyphwikiCompositionMap(),
      getGlyphwikiVariantMap().catch(() => new Map<string, string>()),
    ])
      .then(([compositionMap, variants]) => {
        if (isCancelled) return
        setData({
          compositionMap,
          toCanonical: (character) =>
            canonicalizeComponent(variants, character),
        })
      })
      .catch(console.warn)
    return () => {
      isCancelled = true
    }
  }, [isMissing])
  return data
}

const useGlyphLoading = (drawnGlyphs: GlyphData[]) => {
  const projectId = useStore((state) => state.projectId)
  const missing = drawnGlyphs
    .filter((glyph) => !isGlyphGeometryLoaded(glyph))
    .map(({ id }) => id)
    .join('\0')
  useEffect(() => {
    if (!projectId || !missing) return
    const loadedGlyphIds = Object.values(
      useStore.getState().fontData?.glyphs ?? {}
    )
      .filter(isGlyphGeometryLoaded)
      .map(({ id }) => id)
    loadProjectGlyphGeometryClosure(projectId, missing.split('\0'), {
      loadedGlyphIds,
    })
      .then((loaded) => {
        const state = useStore.getState()
        if (state.projectId === projectId) {
          state.hydrateGlyphGeometry(loaded, { geometryOnly: true })
        }
      })
      .catch(console.warn)
  }, [missing, projectId])
}

const toPath2D = (paths: PathData[]) => new Path2D(packPaths(paths).toSVGPath())

export type Comparison = ReturnType<typeof useComparison>

export const useComparison = (
  editedGlyphId: string | null,
  sceneControllerRef: RefObject<SceneController | null>
) => {
  const projectId = useStore((state) => state.projectId)
  useEffect(() => leaveOtherProject(projectId), [projectId])

  const keptId = useCompareStore((state) => state.glyphId)
  const isDeleted = useStore(
    ({ fontData }) =>
      keptId !== null && fontData !== null && !fontData.glyphs[keptId]
  )
  useEffect(() => {
    if (isDeleted) leaveDeleted()
  }, [isDeleted])

  const isShown = useCompareStore((state) =>
    isComparedBehind(state, editedGlyphId)
  )
  const glyphId = useCompareStore((state) => (isShown ? state.glyphId : null))
  const align = useCompareStore((state) => state.align)
  const alignCount = useCompareStore((state) => state.alignCount)
  const component = useCompareStore(({ offered }) =>
    offered?.glyphId === editedGlyphId ? (offered?.component ?? null) : null
  )
  // Every edit replaces the map of the font, but not these.
  const drawnGlyphs = useStore(
    useShallow((state) =>
      glyphId && state.fontData
        ? listDrawnGlyphs(state.fontData.glyphs, glyphId)
        : NO_GLYPHS
    )
  )
  useGlyphLoading(drawnGlyphs)
  const glyph = drawnGlyphs[0] ?? null

  const axes = useStore((state) => state.fontData?.axes)
  const sources = useStore((state) => state.fontData?.sources)
  const editLocation = useStore((state) => state.editLocation)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const selectedLayerId = useStore((state) => state.selectedLayerId)
  const outline = useMemo(() => {
    const [first] = drawnGlyphs
    const glyphs = Object.fromEntries(
      drawnGlyphs.map((item) => [item.id, item])
    )
    return first
      ? readComparedOutline({ glyphs, axes, sources }, first, {
          editLocation,
          activeMasterId,
        })
      : null
  }, [activeMasterId, axes, drawnGlyphs, editLocation, sources])

  const partData = usePartData(isShown)
  const editedCharacter = useStore((state) =>
    getGlyphCharacter(state.fontData?.glyphs[editedGlyphId ?? ''])
  )
  const isEditedLoaded = useStore((state) =>
    isGlyphGeometryLoaded(state.fontData?.glyphs[editedGlyphId ?? ''])
  )
  const character = getGlyphCharacter(glyph)
  const part = useMemo(
    () =>
      partData && editedCharacter && character
        ? findSharedPart(
            partData.compositionMap,
            partData.toCanonical,
            editedCharacter,
            character,
            component
          )
        : null,
    [character, component, editedCharacter, partData]
  )

  // Measured once: following each edit would hide what the edit changed. Nor
  // again when the outlines come back, which may have been dropped meanwhile.
  const measureKey =
    align === 'part' && part
      ? JSON.stringify([
          editedGlyphId,
          glyphId,
          part,
          alignCount,
          editLocation,
          activeMasterId,
          selectedLayerId,
        ])
      : null
  const [measured, setMeasured] = useState<{
    key: string
    shift: { x: number; y: number } | null
  } | null>(null)
  if (!measureKey && measured) setMeasured(null)
  if (
    measureKey &&
    measured?.key !== measureKey &&
    part &&
    outline &&
    isEditedLoaded
  ) {
    const { fontData } = useStore.getState()
    const edited = fontData?.glyphs[editedGlyphId ?? '']
    const own =
      edited &&
      readEditedOutline(fontData!, edited, {
        editLocation,
        activeMasterId,
        selectedLayerId,
      })
    setMeasured({
      key: measureKey,
      shift: own
        ? alignSharedPart(
            { paths: own.paths, frame: frameOf(fontData!, own.advance) },
            {
              paths: outline.paths,
              frame: frameOf(fontData!, outline.advance),
            },
            part
          )
        : null,
    })
  }
  const shift =
    measureKey && measured?.key === measureKey ? measured.shift : null

  const shapes = useMemo(
    () =>
      outline?.paths.length
        ? {
            fills: outline.shapes
              .map((paths) => paths.filter(({ closed }) => closed))
              .filter((paths) => paths.length > 0)
              .map(toPath2D),
            outline: toPath2D(outline.paths),
          }
        : null,
    [outline]
  )
  const x = shift?.x ?? 0
  const y = shift?.y ?? 0
  useEffect(() => {
    const controller = sceneControllerRef.current
    if (!controller) return
    controller.sceneModel.comparedGlyph = shapes
      ? { ...shapes, x, y }
      : undefined
    controller.canvasController.requestUpdate()
  }, [sceneControllerRef, shapes, x, y])

  const shared = part?.character ?? null
  const isAligned = shift !== null
  const isReady = partData !== null && outline !== null
  const isEmpty = outline !== null && outline.paths.length === 0
  return useMemo(
    () => ({ isShown, part: shared, isAligned, isReady, isEmpty }),
    [isAligned, isEmpty, isReady, isShown, shared]
  )
}
