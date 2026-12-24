import { getGlyphLayer, type FontData, type GlyphData } from '@/domain'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { canBeHabit } from '@/lib/qualityCheck/faultHabits'
import { listGlyphFaults } from '@/lib/qualityCheck/glyphFaults'
import type { OutlineFaultKind } from '@/lib/qualityCheck/outlineFaults'
import {
  resolveFontGlyphs,
  resolveGlyph,
  type ResolvedFont,
  type ResolvedGlyph,
} from '@/lib/qualityCheck/resolvedGlyph'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

const GLYPHS_PER_LOAD = 500

const MAX_BUSY_MS = 8

// Glyphs the store has not loaded, or has let go again. Edited ones are told by
// the time of the edit.
let cacheKey = ''
const loadedCache = new Map<
  string,
  {
    resolved: ResolvedGlyph
    habitKinds: OutlineFaultKind[] | null
    editTime: number | undefined
  }
>()

const readProject = (fontData: FontData) => {
  const { projectId, projectLoadCount, glyphEditTimes } = useStore.getState()
  // Faults are told by comparing the masters.
  const designspace = [
    fontData.unitsPerEm,
    ...Object.keys(fontData.sources ?? {}),
  ]
  return {
    projectId,
    glyphEditTimes,
    key: JSON.stringify([projectId, projectLoadCount, ...designspace]),
  }
}

const createPacer = () => {
  let startedAt = performance.now()
  return async () => {
    if (performance.now() - startedAt < MAX_BUSY_MS) return
    await yieldToPage()
    startedAt = performance.now()
  }
}

const isLoaded = (glyph: GlyphData) =>
  getGlyphLayer(glyph, glyph.activeLayerId) !== null

// Null for a glyph without an outline.
const listHabitKinds = (fontData: FontData, glyph: GlyphData) =>
  getGlyphLayer(glyph, null)?.paths.length
    ? [
        ...new Set(
          listGlyphFaults(fontData, glyph)
            .filter(canBeHabit)
            .map(({ kind }) => kind)
        ),
      ]
    : null

const load = async (
  fontData: FontData,
  { projectId, glyphEditTimes, key }: ReturnType<typeof readProject>
): Promise<ResolvedFont> => {
  const resolved = resolveFontGlyphs(fontData)
  if (!projectId) return resolved
  if (cacheKey !== key) {
    loadedCache.clear()
    cacheKey = key
  }
  const missingIds: string[] = []
  for (const { id } of Object.values(fontData.glyphs)) {
    if (resolved.glyphs[id]) continue
    const cached = loadedCache.get(id)
    if (cached && cached.editTime === glyphEditTimes[id]) {
      resolved.glyphs[id] = cached.resolved
    } else {
      missingIds.push(id)
    }
  }
  const loadedGlyphIds = new Set(Object.keys(resolved.glyphs))
  const pace = createPacer()
  for (let index = 0; index < missingIds.length; index += GLYPHS_PER_LOAD) {
    const glyphs = await loadProjectGlyphGeometryClosure(
      projectId,
      missingIds.slice(index, index + GLYPHS_PER_LOAD),
      { loadedGlyphIds }
    )
    for (const glyph of glyphs) {
      loadedGlyphIds.add(glyph.id)
      if (!isLoaded(glyph)) continue
      const entry = {
        resolved: resolveGlyph(glyph),
        habitKinds: listHabitKinds(fontData, glyph),
        editTime: glyphEditTimes[glyph.id],
      }
      resolved.glyphs[glyph.id] = entry.resolved
      loadedCache.set(glyph.id, entry)
      await pace()
    }
    await yieldToPage()
  }
  return resolved
}

// One after the other, so that the next finds what this one has loaded.
let lastLoad: Promise<unknown> = Promise.resolve()

export const loadWholeFont = (fontData: FontData) => {
  const project = readProject(fontData)
  const loading = lastLoad.then(() => load(fontData, project))
  lastLoad = loading.catch(() => undefined)
  return loading
}

// Leaves out what was changed here: many slips of one person are no habit.
export const listHabitKindsOfFont = async (
  fontData: FontData,
  changedIds: readonly string[]
) => {
  await loadWholeFont(fontData)
  const changed = new Set(changedIds)
  const kindsOfGlyphs: OutlineFaultKind[][] = []
  const pace = createPacer()
  for (const glyph of Object.values(fontData.glyphs)) {
    if (changed.has(glyph.id)) continue
    const kinds = isLoaded(glyph)
      ? listHabitKinds(fontData, glyph)
      : loadedCache.get(glyph.id)?.habitKinds
    if (kinds) kindsOfGlyphs.push(kinds)
    await pace()
  }
  return kindsOfGlyphs
}
