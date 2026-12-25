import { packPaths } from '@/font/packPaths'
import { VarPackedPath } from '@/font/VarPackedPath'
import {
  findSourceIdAtLocation,
  getShownLayer,
  isInterpolatedGlyphLocation,
} from '@/font/designspaceLocation'
import { findGuidelineSource } from '@/font/fontGuidelines'
import { interpolateGlyphLayer } from '@/font/glyphInterpolation'
import {
  type FontData,
  type GlyphGuideline,
  type GlyphLayerData,
  type GuidelineScope,
  type PathData,
} from '@/domain'
import type { ComponentData, GuidelineData, PositionedGlyph } from '@/sceneView'
import { getComponentMatrix } from '@/domain/componentTransform'
import { listShownStrokes } from '@/lib/strokes/shownStrokes'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import type { OutlinePreview } from '@/store/types'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  getGlyphInkBounds,
  getTextKerningValue,
} from '@/features/editor/canvas/workspace/layout/textKerning'
import { shapeGlyphRuns } from '@/features/editor/canvas/workspace/layout/textShaping'
import {
  ColumnPen,
  getColumnFrameAtPoint,
  listColumnRuns,
} from '@/features/editor/vertical/column'
import { getComponentsExtent } from '@/font/inkExtent'

export interface LayerGeometryCacheEntry {
  glyphId: string
  layerId: string
  layerRef: object
  pointRefs: Array<{ pathId: string; nodeId: string }>
  varPath: InstanceType<typeof VarPackedPath>
  components: ComponentData[]
  guidelines: GuidelineData[]
}

interface BuildPositionedGlyphsOptions {
  activeMasterId?: string | null
  activeToolId: ToolId
  editLocation: Record<string, number>
  editorActiveGlyphIndex: number
  editorGlyphIds: string[]
  fontData: FontData | null
  selectedLayerId: string | null
  layerGeometryCache: Map<string, LayerGeometryCacheEntry>
  outlinePreview?: OutlinePreview | null
  showGuidelines?: boolean
  isInColumn?: boolean
}

interface ResolvedLayer {
  layer: GlyphLayerData
  cacheKey: string
  isInterpolated: boolean
}

const pruneStaleLayerGeometryCache = (
  fontData: FontData,
  layerGeometryCache: Map<string, LayerGeometryCacheEntry>
) => {
  for (const [cacheKey, entry] of layerGeometryCache) {
    if (
      fontData.glyphs[entry.glyphId]?.layers?.[entry.layerId] !== entry.layerRef
    ) {
      layerGeometryCache.delete(cacheKey)
    }
  }
}

const toGuidelineData = (
  owner: { id: string; guidelines?: GlyphGuideline[] } | null,
  scope: GuidelineScope
): GuidelineData[] =>
  (owner?.guidelines ?? []).map(({ id, x, y, angle, locked, name }) => ({
    scope,
    id,
    ownerId: owner!.id,
    x,
    y,
    angle,
    locked,
    name,
  }))

const listPointRefs = (paths: PathData[]) =>
  paths.flatMap((path) =>
    path.nodes.map((node) => ({ pathId: path.id, nodeId: node.id }))
  )

// The same glyph with other outlines, to show what an edit will do.
export const withPreviewPaths = (
  positioned: PositionedGlyph,
  paths: PathData[]
): PositionedGlyph => ({
  ...positioned,
  glyph: {
    ...positioned.glyph,
    path: packPaths(paths),
    flattenedPath2d: undefined,
    closedContoursPath2d: undefined,
  },
  pointRefs: listPointRefs(paths),
  strokes: listShownStrokes(paths),
})

const resolveGlyphLayerForLocation = (
  fontData: FontData,
  glyphId: string,
  selectedLayerId: string | null,
  editLocation: Record<string, number>,
  activeMasterId: string | null,
  isActive: boolean
): ResolvedLayer | null => {
  const glyph = fontData.glyphs[glyphId]
  if (!glyph) {
    return null
  }

  if (isInterpolatedGlyphLocation(fontData, glyph, editLocation)) {
    const result = interpolateGlyphLayer({
      glyph,
      axes: fontData.axes,
      sources: fontData.sources,
      location: editLocation,
      fontLines: fontData,
    })
    if (!result.layer) {
      return result.baseLayer
        ? {
            layer: result.baseLayer,
            cacheKey: `${glyphId}:interpolation-fallback:${result.baseLayer.id}:${JSON.stringify(editLocation)}`,
            isInterpolated: true,
          }
        : null
    }
    return {
      layer: result.layer,
      cacheKey: `${glyphId}:interpolated:${JSON.stringify(editLocation)}`,
      isInterpolated: true,
    }
  }

  const sourceId = findSourceIdAtLocation(
    fontData,
    editLocation,
    activeMasterId
  )
  const layer = getShownLayer(
    glyph,
    sourceId && !isActive ? null : selectedLayerId,
    sourceId
  )
  return layer
    ? { layer, cacheKey: `${glyphId}:${layer.id}`, isInterpolated: false }
    : null
}

const buildComponentPath2D = (
  componentGlyphId: string,
  fontData: FontData,
  selectedLayerId: string | null,
  editLocation: Record<string, number>,
  activeMasterId: string | null,
  layerGeometryCache: Map<string, LayerGeometryCacheEntry>,
  depth = 0,
  visited = new Set<string>()
): Path2D | undefined => {
  if (depth > 8 || visited.has(componentGlyphId)) {
    return undefined
  }

  const sourceGlyph = fontData.glyphs[componentGlyphId]
  const resolvedLayer = resolveGlyphLayerForLocation(
    fontData,
    componentGlyphId,
    selectedLayerId,
    editLocation,
    activeMasterId,
    false
  )
  const sourceLayer = resolvedLayer?.layer
  if (!sourceGlyph || !sourceLayer) {
    return undefined
  }

  const nextVisited = new Set(visited)
  nextVisited.add(componentGlyphId)
  const sourceCacheKey = resolvedLayer.cacheKey
  const sourceCachedGeometry = layerGeometryCache.get(sourceCacheKey)
  const sourceVarPath =
    !resolvedLayer.isInterpolated &&
    sourceCachedGeometry &&
    sourceCachedGeometry.layerRef === sourceLayer
      ? sourceCachedGeometry.varPath
      : packPaths(sourceLayer.paths)
  const combinedPath = new Path2D(sourceVarPath.toSVGPath())

  for (const componentRef of sourceLayer.componentRefs) {
    const nestedPath = buildComponentPath2D(
      componentRef.glyphId,
      fontData,
      selectedLayerId,
      editLocation,
      activeMasterId,
      layerGeometryCache,
      depth + 1,
      nextVisited
    )
    if (!nestedPath) {
      continue
    }
    const matrix = getComponentMatrix(componentRef)
    combinedPath.addPath(
      nestedPath,
      new DOMMatrix([
        matrix.a,
        matrix.b,
        matrix.c,
        matrix.d,
        matrix.e,
        matrix.f,
      ])
    )
  }

  return combinedPath
}

export const buildPositionedGlyphs = ({
  activeMasterId = null,
  activeToolId,
  editLocation,
  editorActiveGlyphIndex,
  editorGlyphIds,
  fontData,
  selectedLayerId,
  layerGeometryCache,
  outlinePreview = null,
  showGuidelines = true,
  isInColumn = false,
}: BuildPositionedGlyphsOptions): PositionedGlyph[] => {
  if (!fontData) {
    layerGeometryCache.clear()
    return []
  }
  pruneStaleLayerGeometryCache(fontData, layerGeometryCache)

  const glyphRuns: Array<
    ReturnType<typeof shapeGlyphRuns>[number] & { kernedGlyphId?: string }
  > = isInColumn
    ? listColumnRuns(
        fontData,
        editorGlyphIds,
        activeToolId === 'text' ? null : editorActiveGlyphIndex
      )
    : activeToolId === 'text'
      ? shapeGlyphRuns(fontData, editorGlyphIds)
      : editorGlyphIds.map((glyphId, index) => ({
          glyphId,
          sourceGlyphIds: [glyphId],
          sourceStartIndex: index,
          sourceLength: 1,
        }))

  const column = isInColumn ? new ColumnPen(fontData) : null
  let cursorX = 0
  let previousGlyphId: string | null = null
  let previousAdvanceEndX = 0
  // Kerning follows the edit location's master, like the outlines do.
  const kerningMasterId = findSourceIdAtLocation(
    fontData,
    editLocation,
    activeMasterId
  )
  return glyphRuns
    .map((run) => {
      const glyph = fontData.glyphs[run.glyphId]
      const resolvedLayer = resolveGlyphLayerForLocation(
        fontData,
        run.glyphId,
        selectedLayerId,
        editLocation,
        activeMasterId,
        run.glyphId === editorGlyphIds[editorActiveGlyphIndex]
      )
      if (!glyph || !resolvedLayer) {
        return null
      }
      const isPreviewed =
        outlinePreview?.glyphId === glyph.id &&
        outlinePreview.layerId === resolvedLayer.layer.id
      const activeLayer = isPreviewed
        ? { ...resolvedLayer.layer, paths: outlinePreview.paths }
        : resolvedLayer.layer
      const kerningWithPrevious = getTextKerningValue(
        fontData,
        previousGlyphId,
        run.kernedGlyphId ?? glyph.id,
        kerningMasterId,
        column ? 'vertical' : 'horizontal'
      )
      if (!column) cursorX += kerningWithPrevious

      const cacheKey = resolvedLayer.cacheKey
      const cachedGeometry = layerGeometryCache.get(cacheKey)
      let pointRefs: Array<{ pathId: string; nodeId: string }>
      let varPath: InstanceType<typeof VarPackedPath>
      let components: ComponentData[]
      let guidelines: GuidelineData[]

      if (
        !resolvedLayer.isInterpolated &&
        cachedGeometry &&
        cachedGeometry.layerRef === activeLayer
      ) {
        pointRefs = cachedGeometry.pointRefs
        varPath = cachedGeometry.varPath
        components = cachedGeometry.components
        guidelines = cachedGeometry.guidelines
      } else {
        pointRefs = listPointRefs(activeLayer.paths)
        varPath = packPaths(activeLayer.paths)
        components = []
        for (const componentRef of activeLayer.componentRefs) {
          const basePath2d = buildComponentPath2D(
            componentRef.glyphId,
            fontData,
            selectedLayerId,
            editLocation,
            activeMasterId,
            layerGeometryCache
          )
          if (!basePath2d) {
            continue
          }
          // Bake the placement transform into the path so shear/rotation/scale
          // render; the draw layer fills path2d directly.
          const matrix = getComponentMatrix(componentRef)
          const path2d = new Path2D()
          path2d.addPath(
            basePath2d,
            new DOMMatrix([
              matrix.a,
              matrix.b,
              matrix.c,
              matrix.d,
              matrix.e,
              matrix.f,
            ])
          )
          components.push({
            name: componentRef.glyphId,
            transformation: {
              translateX: componentRef.x,
              translateY: componentRef.y,
              scaleX: componentRef.scaleX,
              scaleY: componentRef.scaleY,
              rotation: componentRef.rotation,
            },
            path2d,
          })
        }
        guidelines = toGuidelineData(activeLayer, 'glyph')

        if (!resolvedLayer.isInterpolated) {
          layerGeometryCache.set(cacheKey, {
            glyphId: glyph.id,
            layerId: activeLayer.id,
            layerRef: activeLayer,
            pointRefs,
            varPath,
            components,
            guidelines,
          })
        }
      }

      const isAtCursor =
        run.sourceStartIndex <= editorActiveGlyphIndex &&
        editorActiveGlyphIndex < run.sourceStartIndex + run.sourceLength
      const isEditing =
        !resolvedLayer.isInterpolated && activeToolId !== 'text' && isAtCursor
      const place = column?.place(activeLayer, kerningWithPrevious)
      if (place && isAtCursor) {
        place.vertical.componentsExtent = getComponentsExtent(
          activeLayer,
          (glyphId) =>
            resolveGlyphLayerForLocation(
              fontData,
              glyphId,
              selectedLayerId,
              editLocation,
              activeMasterId,
              false
            )?.layer
        )
      }
      const guidelineSource = isEditing
        ? findGuidelineSource(fontData, activeLayer, kerningMasterId)
        : null
      const positionedGlyph: PositionedGlyph = {
        glyph: {
          path: varPath,
          xAdvance: activeLayer.metrics.width,
          metrics: activeLayer.metrics,
          inkBounds: getGlyphInkBounds(activeLayer),
          kerningWithPrevious: column ? 0 : kerningWithPrevious,
          previousAdvanceEndX,
          components,
          guidelines: showGuidelines
            ? [...toGuidelineData(guidelineSource, 'font'), ...guidelines]
            : [],
          flattenedPath2d: undefined,
          closedContoursPath2d: undefined,
        },
        glyphId: glyph.id,
        layerId: activeLayer.id,
        displayCharacter: getGlyphUnicodeChar(glyph) ?? glyph.name ?? glyph.id,
        x: place?.x ?? cursorX,
        y: place?.y ?? 0,
        pointRefs: resolvedLayer.isInterpolated ? [] : pointRefs,
        strokes: isEditing ? listShownStrokes(activeLayer.paths) : undefined,
        sourceGlyphIds: run.sourceGlyphIds,
        sourceStartIndex: run.sourceStartIndex,
        sourceLength: run.sourceLength,
        isEditing,
        isSelected: isAtCursor,
        isEmpty:
          activeLayer.paths.length === 0 &&
          activeLayer.componentRefs.length === 0,
        ...(place && { vertical: place.vertical }),
        ...(isPreviewed &&
          outlinePreview.isBeforeShown && {
            before: packPaths(resolvedLayer.layer.paths),
          }),
      }
      previousGlyphId = run.kernedGlyphId ?? glyph.id
      previousAdvanceEndX = cursorX + activeLayer.metrics.width
      cursorX = previousAdvanceEndX
      return positionedGlyph
    })
    .filter((glyph): glyph is PositionedGlyph => Boolean(glyph))
}

export const getGlyphFrameAtPoint = (
  point: { x: number; y: number },
  positionedGlyphs: PositionedGlyph[],
  fontData: FontData | null
) => {
  const metrics = fontData?.lineMetricsHorizontalLayout
  const yMin = metrics?.descender?.value ?? -220
  const yMax = metrics?.ascender?.value ?? 900
  if (positionedGlyphs[0]?.vertical) {
    return getColumnFrameAtPoint(point, positionedGlyphs)
  }

  for (let index = positionedGlyphs.length - 1; index >= 0; index -= 1) {
    const positionedGlyph = positionedGlyphs[index]
    const xMin = positionedGlyph.x
    const xMax = positionedGlyph.x + positionedGlyph.glyph.xAdvance
    const translatedX = point.x
    const translatedY = point.y - positionedGlyph.y
    if (
      translatedX >= xMin &&
      translatedX <= xMax &&
      translatedY >= yMin &&
      translatedY <= yMax
    ) {
      return {
        glyphId: positionedGlyph.glyphId ?? null,
        glyphIndex: positionedGlyph.sourceStartIndex ?? index,
        glyphCursorEndIndex:
          (positionedGlyph.sourceStartIndex ?? index) +
          (positionedGlyph.sourceLength ?? 1),
        xMin,
        xMax,
      }
    }
  }

  return null
}
