import type { FontData } from '@/domain'
import { readComparedOutline } from '@/features/editor/compare/shownOutline'
import {
  keyOfMaster,
  listSample,
  loadShownGlyphs,
} from '@/features/editor/strokes/fontWeight'
import { packPaths } from '@/font/packPaths'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import { readInk } from '@/lib/measure/ink'
import type { Side } from '@/lib/measure/measureInk'
import {
  findUsualThickness,
  sampleCharacter,
  type UsualThickness,
} from '@/lib/measure/usualThickness'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

const STEP_MS = 8

interface Measured {
  glyphs: FontData['glyphs']
  // Null until it was measured for the first time.
  usual: UsualThickness | null
}

let projectId: string | null = null
let measured = new Map<string, Measured>()

const measureMaster = async (
  project: string,
  fontData: FontData,
  masterId: string | null,
  isBusy: () => boolean
) => {
  const { axes, glyphs: known, sources, unitsPerEm = 1000 } = fontData
  const ids = listSample(fontData)
  while (isBusy()) await yieldToPage()
  const glyphs = await loadShownGlyphs(project, known, ids)
  const place = {
    editLocation: sources?.[masterId ?? '']?.location ?? {},
    activeMasterId: masterId,
  }
  const sample: Side[][] = []
  let stepEnd = 0
  for (const id of ids) {
    while (isBusy() || performance.now() >= stepEnd) {
      await yieldToPage()
      stepEnd = performance.now() + STEP_MS
    }
    if (!glyphs[id] || listUndrawnShapes(glyphs[id], glyphs).length > 0) {
      continue
    }
    const outline = readComparedOutline(
      { glyphs, axes, sources },
      glyphs[id],
      place
    )
    if (!outline?.paths.length) continue
    const ink = readInk(outline.shapes.map(packPaths))
    sample.push(sampleCharacter(ink, unitsPerEm))
  }
  return findUsualThickness(sample, unitsPerEm)
}

export const readFontThickness = (masterId: string | null) =>
  useStore.getState().projectId === projectId
    ? (measured.get(keyOfMaster(masterId))?.usual ?? null)
    : null

// Measures the characters of a master, again only when some have changed. True
// when there are new numbers. Waits while the page is busy.
export const updateFontThickness = async (
  masterId: string | null,
  isBusy = () => false
) => {
  const { fontData, projectId: project } = useStore.getState()
  if (!project || !fontData) return false
  if (project !== projectId) {
    projectId = project
    measured = new Map()
  }
  const key = keyOfMaster(masterId)
  const before = measured.get(key)
  if (before?.glyphs === fontData.glyphs) return false
  const entry: Measured = {
    glyphs: fontData.glyphs,
    usual: before?.usual ?? null,
  }
  measured.set(key, entry)
  entry.usual = await measureMaster(project, fontData, masterId, isBusy)
  return true
}
