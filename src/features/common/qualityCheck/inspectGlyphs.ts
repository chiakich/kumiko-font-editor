import { getActiveLayerId, type FontData, type GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { loadProjectGlyphGeometries } from '@/lib/project/projectRepository'
import {
  inspectGlyph,
  type GlyphInspection,
} from '@/lib/qualityCheck/qualityLint'
import { createPacer } from '@/lib/yieldToPage'
import { useStore } from '@/store'

const GLYPHS_PER_LOAD = 100

interface KnownInspection {
  found: GlyphInspection
  editTime: number | undefined
  // Null for one that was only read from the disk.
  layers: WeakRef<object> | null
}

// Of each glyph once, though its outlines are let go of right after it.
let cacheKey = ''
const cache = new Map<string, KnownInspection>()

// One after the other, so that the next finds what this one has read.
let lastRun: Promise<unknown> = Promise.resolve()

interface Options {
  onProgress?: (doneCount: number) => void
  isCancelled?: () => boolean
}

const run = async (
  fontData: FontData,
  glyphIds: string[],
  {
    projectId,
    projectLoadCount,
    glyphEditTimes,
  }: ReturnType<typeof useStore.getState>,
  { onProgress, isCancelled = () => false }: Options
) => {
  // Faults are told by comparing the masters.
  const key = JSON.stringify([
    projectId,
    projectLoadCount,
    fontData.unitsPerEm,
    ...Object.keys(fontData.sources ?? {}),
  ])
  if (cacheKey !== key) {
    cache.clear()
    cacheKey = key
  }
  const isKnown = (id: string) => {
    const known = cache.get(id)
    const glyph = fontData.glyphs[id]
    if (!known || !glyph || known.editTime !== glyphEditTimes[id]) return false
    return (
      !isGlyphGeometryLoaded(glyph) ||
      (known.layers?.deref() === glyph.layers &&
        known.found.layerId === getActiveLayerId(glyph))
    )
  }
  // One that cannot be checked is left out, and the others go on.
  const inspect = (glyph: GlyphData, layers: WeakRef<object> | null) => {
    try {
      const found = inspectGlyph(glyph, fontData)
      cache.set(glyph.id, {
        layers,
        found,
        editTime: glyphEditTimes[glyph.id],
      })
    } catch (error) {
      console.warn(error)
      cache.delete(glyph.id)
    }
  }

  const pace = createPacer()
  const total = glyphIds.length
  const unread: string[] = []
  for (const [index, id] of glyphIds.entries()) {
    const glyph = fontData.glyphs[id]
    if (!glyph) continue
    if (isGlyphGeometryLoaded(glyph)) {
      if (!isKnown(id)) inspect(glyph, new WeakRef(glyph.layers!))
    } else if (!isKnown(id)) {
      unread.push(id)
    }
    if (await pace()) onProgress?.(index + 1 - unread.length)
    if (isCancelled()) return null
  }
  let doneCount = total - unread.length
  for (let start = 0; start < unread.length; start += GLYPHS_PER_LOAD) {
    const ids = unread.slice(start, start + GLYPHS_PER_LOAD)
    const glyphs = projectId
      ? await loadProjectGlyphGeometries(projectId, ids).catch(
          (error: unknown) => {
            console.warn(error)
            return []
          }
        )
      : []
    for (const glyph of glyphs) {
      if (isGlyphGeometryLoaded(glyph)) inspect(glyph, null)
      await pace()
    }
    doneCount += ids.length
    if (isCancelled()) return null
    onProgress?.(doneCount)
  }
  return glyphIds.flatMap((id) => (isKnown(id) ? cache.get(id)!.found : []))
}

// Null when it was cancelled. Shorter than asked for what cannot be read.
export const inspectGlyphs = (
  fontData: FontData,
  glyphIds: string[],
  options: Options = {}
): Promise<GlyphInspection[] | null> => {
  const state = useStore.getState()
  const running = lastRun.then(() =>
    options.isCancelled?.() ? null : run(fontData, glyphIds, state, options)
  )
  lastRun = running.catch(() => undefined)
  return running
}
