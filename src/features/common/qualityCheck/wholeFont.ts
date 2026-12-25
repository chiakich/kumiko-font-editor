import { getActiveLayerId, getGlyphLayer } from '@/domain'
import type { FontData, GlyphData } from '@/domain'
import { inspectGlyphs } from '@/features/common/qualityCheck/inspectGlyphs'
import { loadProjectGlyphGeometries } from '@/lib/project/projectRepository'
import {
  packGlyph,
  type GlyphTransferChunk,
  type PackedGlyph,
} from '@/lib/qualityCheck/glyphTransfer'
import { listHabitKinds } from '@/lib/qualityCheck/qualityLint'
import { resolveGlyph } from '@/lib/qualityCheck/resolvedGlyph'
import { useStore } from '@/store'

const GLYPHS_PER_CHUNK = 100

interface SentGlyph {
  // Of the last edit that it had. NaN when that cannot be told, equal to none.
  editTime: number | undefined
  // Null for one that was only read from the disk.
  glyph: WeakRef<GlyphData> | null
  // The one that is read from the disk.
  isFirstLayer: boolean
}

const hasLayer = (glyph: GlyphData) =>
  getGlyphLayer(glyph, glyph.activeLayerId) !== null

const isFirstLayerActive = (glyph: GlyphData) =>
  getActiveLayerId(glyph) ===
  getActiveLayerId({ ...glyph, activeLayerId: null })

const keyOfProject = (fontData: FontData) => {
  const { projectId, projectLoadCount } = useStore.getState()
  return JSON.stringify([
    projectId,
    projectLoadCount,
    fontData.unitsPerEm,
    ...Object.keys(fontData.sources ?? {}),
  ])
}

// Remembers what a worker holds without holding any of it here, as all outlines
// of a large font do not fit in the memory of the page.
export const createFontTransfer = () => {
  let sentKey = ''
  const sent = new Map<string, SentGlyph>()

  // A chunk counts as held once the caller asks for the next one.
  return async function* takeChanges(
    fontData: FontData
  ): AsyncGenerator<GlyphTransferChunk> {
    const { projectId, glyphEditTimes } = useStore.getState()
    const key = keyOfProject(fontData)
    const removedIds = [...sent.keys()].filter(
      (id) => key !== sentKey || !fontData.glyphs[id]
    )
    if (removedIds.length > 0) {
      yield { glyphs: [], removedIds }
      removedIds.forEach((id) => sent.delete(id))
    }
    sentKey = key

    const inMemory: GlyphData[] = []
    const unread: string[] = []
    for (const glyph of Object.values(fontData.glyphs)) {
      const known = sent.get(glyph.id)
      if (hasLayer(glyph)) {
        if (known?.glyph?.deref() !== glyph) inMemory.push(glyph)
      } else if (
        !known?.isFirstLayer ||
        known.editTime !== glyphEditTimes[glyph.id]
      ) {
        unread.push(glyph.id)
      }
    }

    const send = async function* (glyphs: GlyphData[], isFromDisk: boolean) {
      const packed: PackedGlyph[] = glyphs.map((glyph) =>
        packGlyph(resolveGlyph(glyph))
      )
      yield { glyphs: packed, removedIds: [] }
      const current = useStore.getState().fontData?.glyphs
      for (const glyph of glyphs) {
        sent.set(glyph.id, {
          // The given font may be older than the edit times.
          editTime:
            isFromDisk || current?.[glyph.id] === glyph
              ? glyphEditTimes[glyph.id]
              : NaN,
          glyph: isFromDisk ? null : new WeakRef(glyph),
          isFirstLayer: isFirstLayerActive(glyph),
        })
      }
    }
    for (let at = 0; at < inMemory.length; at += GLYPHS_PER_CHUNK) {
      yield* send(inMemory.slice(at, at + GLYPHS_PER_CHUNK), false)
    }
    if (!projectId) return
    for (let at = 0; at < unread.length; at += GLYPHS_PER_CHUNK) {
      const ids = unread.slice(at, at + GLYPHS_PER_CHUNK)
      const glyphs = await loadProjectGlyphGeometries(projectId, ids)
      yield* send(glyphs.filter(hasLayer), true)
    }
  }
}

// Leaves out what was changed here: many slips of one person are no habit.
export const listHabitKindsOfFont = async (
  fontData: FontData,
  changedIds: readonly string[]
) => {
  const changed = new Set(changedIds)
  const inspections = await inspectGlyphs(
    fontData,
    Object.keys(fontData.glyphs).filter((id) => !changed.has(id))
  )
  return (inspections ?? [])
    .filter(({ hasOutlines }) => hasOutlines)
    .map(listHabitKinds)
}
