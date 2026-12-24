import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  buildPositionedGlyphs,
  type LayerGeometryCacheEntry,
} from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { getTextKerningValue } from '@/features/editor/canvas/workspace/layout/textKerning'
import { findSourceIdAtLocation } from '@/font/designspaceLocation'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import type { PositionedGlyph } from '@/sceneView'
import type { GlobalState } from '@/store'

export interface ProofShape {
  path: Path2D
  advance: number
}

const MAX_LOADED = 400
const FIRST_RETRY = 1000
const LONGEST_RETRY = 30_000

export const toProofShape = ({ glyph }: PositionedGlyph): ProofShape => {
  const outline = glyph.path.toPath2D()
  const components = glyph.components?.flatMap(({ path2d }) => path2d ?? [])
  if (!components?.length) {
    return { path: outline, advance: glyph.xAdvance }
  }
  const path = new Path2D()
  path.addPath(outline)
  components.forEach((component) => path.addPath(component))
  return { path, advance: glyph.xAdvance }
}

const listComponentIds = ({ layers }: GlyphData) =>
  Object.values(layers ?? {}).flatMap(({ componentRefs }) =>
    componentRefs.map(({ glyphId }) => glyphId)
  )

// Glyphs for the proof stay out of the store: putting them there would redraw
// the canvas and make the quality check start again.
export const createProofShapes = (onLoaded: () => void) => {
  const layerGeometryCache = new Map<string, LayerGeometryCacheEntry>()
  const shapes = new WeakMap<object, ProofShape>()
  // From the database, for as long as the store has the same glyph and masters:
  // a new master is written there without touching glyphs that are not loaded.
  const loaded = new Map<
    string,
    {
      known: GlyphData
      sources: FontData['sources']
      glyph: GlyphData | null
    }
  >()
  const loading = new Set<string>()
  let isStopped = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let retryWait = FIRST_RETRY

  const load = async (
    projectId: string,
    ids: string[],
    { glyphs: known, sources }: FontData
  ) => {
    ids.forEach((id) => loading.add(id))
    let records: GlyphData[] | null = null
    try {
      records = await loadProjectGlyphGeometryClosure(projectId, ids)
    } catch (error) {
      console.warn('Loading glyphs for the proof failed.', error)
    }
    ids.forEach((id) => loading.delete(id))
    if (isStopped) return
    if (!records) {
      clearTimeout(retry)
      retry = setTimeout(() => {
        retry = undefined
        onLoaded()
      }, retryWait)
      retryWait = Math.min(retryWait * 2, LONGEST_RETRY)
      return
    }
    retryWait = FIRST_RETRY
    if (loaded.size > MAX_LOADED) loaded.clear()
    // One that the database does not have is not asked for again.
    for (const id of ids) {
      loaded.set(id, { known: known[id]!, sources, glyph: null })
    }
    for (const glyph of records) {
      if (known[glyph.id]) {
        loaded.set(glyph.id, { known: known[glyph.id]!, sources, glyph })
      }
    }
    onLoaded()
  }

  const collect = ({ glyphs, sources }: FontData, glyphIds: string[]) => {
    const found: FontData['glyphs'] = {}
    const missing: string[] = []
    const queue = [...glyphIds]
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      const known = glyphs[id]
      if (!known || found[id]) continue
      const kept = loaded.get(id)
      const isLoaded = isGlyphGeometryLoaded(known)
      // An old copy is shown until there is a new one.
      const glyph = isLoaded ? known : kept?.glyph
      if (glyph) {
        found[id] = glyph
        queue.push(...listComponentIds(glyph))
      }
      const isFresh =
        isLoaded || (kept?.known === known && kept.sources === sources)
      if (!isFresh && !loading.has(id)) missing.push(id)
    }
    return { found, missing }
  }

  const read = (
    state: GlobalState,
    currentId: string,
    glyphIds: string[]
  ): Map<string, ProofShape> => {
    const { fontData, projectId } = state
    if (!fontData) return new Map()
    const ids = [...new Set([currentId, ...glyphIds])]
    const { found, missing } = collect(fontData, ids)
    // The canvas loads the one that is edited.
    const toLoad = missing.filter((id) => id !== currentId)
    if (projectId && toLoad.length > 0 && retry === undefined) {
      void load(projectId, toLoad, fontData)
    }
    // Their own layer stays the same when the glyph they are made of changes.
    for (const [key, { layerRef }] of layerGeometryCache) {
      const { componentRefs } = layerRef as GlyphLayerData
      if (componentRefs.length > 0) layerGeometryCache.delete(key)
    }
    const positioned = buildPositionedGlyphs({
      activeMasterId: state.activeMasterId,
      activeToolId: 'pointer',
      editLocation: state.editLocation,
      editorActiveGlyphIndex: 0,
      editorGlyphIds: ids.filter((id) => found[id]),
      fontData: {
        ...fontData,
        glyphs: found,
        // The distances are read for the pairs of the text instead.
        kerningPairs: undefined,
        kerningPairsByMaster: undefined,
        openTypeFeatures: undefined,
      },
      layerGeometryCache,
      outlinePreview: state.outlinePreview,
      selectedLayerId: state.selectedLayerId,
      showGuidelines: false,
    })
    return new Map(
      positioned.map((item) => {
        const { path } = item.glyph
        let shape = shapes.get(path)
        if (!shape) {
          shape = toProofShape(item)
          shapes.set(path, shape)
        }
        return [item.glyphId!, shape]
      })
    )
  }

  return {
    read,
    stop: () => {
      isStopped = true
      clearTimeout(retry)
    },
  }
}

const createKerningReader = () => {
  let sources: unknown[] = []
  let values = new Map<string, number>()
  return (state: GlobalState, left: string | null, right: string | null) => {
    const { fontData } = state
    if (!fontData || left === null || right === null) return 0
    const masterId = findSourceIdAtLocation(
      fontData,
      state.editLocation,
      state.activeMasterId
    )
    const next = [
      fontData.kerningGroups,
      fontData.kerningPairs,
      fontData.kerningPairsByMaster,
      fontData.openTypeFeatures,
      masterId,
    ]
    if (next.some((source, index) => source !== sources[index])) {
      sources = next
      values = new Map()
    }
    const key = JSON.stringify([left, right])
    let value = values.get(key)
    if (value === undefined) {
      value = getTextKerningValue(fontData, left, right, masterId)
      values.set(key, value)
    }
    return value
  }
}

export const readProofKerning = createKerningReader()
