import { useEffect } from 'react'
import { create } from 'zustand'
import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { useUnfinishedStore } from '@/features/common/unfinished/unfinishedStore'
import { listDirectSlots } from '@/lib/components/missingParts'
import {
  measurePartFace,
  MIN_FACE_SAMPLES,
  type FaceSample,
} from '@/lib/components/partFace'
import {
  frameOfLayer,
  isBlankLayer,
  listMasters,
  masterIdOf,
  type FontHabits,
} from '@/lib/components/unfinishedLayers'
import { isEmptyGlyphToEdit } from '@/lib/glyph/glyphBlankness'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphwikiCompositionMap } from '@/lib/glyph/glyphwikiComposition'
import { mayMissShapes } from '@/lib/glyph/undrawnShapes'
import { loadProjectGlyphGeometries } from '@/lib/project/projectRepository'
import { createPacer } from '@/lib/yieldToPage'
import { useStore, type GlobalState } from '@/store'

const SAMPLE_COUNT = 600
const GLYPHS_PER_LOAD = 100
const USUAL_SHARE = 0.9
// All characters of the font were scaled or moved, for example.
const MAX_EDITED_SHARE = 0.1

interface Measured {
  key: string
  habits: FontHabits | null
  editTimes: ReadonlyMap<string, number | undefined>
}

const useMeasured = create<{ measured: Measured | null }>(() => ({
  measured: null,
}))
let running: { key: string; habits: Promise<FontHabits | null> } | null = null

const keyOf = ({
  projectId,
  projectLoadCount,
  fontData,
}: Pick<GlobalState, 'projectId' | 'projectLoadCount' | 'fontData'>) => {
  const metrics = fontData?.lineMetricsHorizontalLayout
  return JSON.stringify([
    projectId,
    projectLoadCount,
    fontData?.unitsPerEm,
    metrics?.ascender?.value,
    metrics?.descender?.value,
    ...Object.keys(fontData?.sources ?? {}),
  ])
}

const isCurrent = (measured: Measured, state: GlobalState) => {
  if (measured.key !== keyOf(state)) return false
  let editedCount = 0
  for (const [id, time] of measured.editTimes) {
    if (state.glyphEditTimes[id] !== time) editedCount += 1
  }
  return editedCount <= measured.editTimes.size * MAX_EDITED_SHARE
}

const pickEvenly = <T>(items: T[], count: number) => {
  const step = Math.max(1, items.length / count)
  return Array.from(
    { length: Math.min(count, items.length) },
    (_, index) => items[Math.floor(index * step)]!
  )
}

const readGlyphs = async function* (
  projectId: string,
  ids: string[],
  { glyphs }: FontData
) {
  for (let start = 0; start < ids.length; start += GLYPHS_PER_LOAD) {
    const batch = ids.slice(start, start + GLYPHS_PER_LOAD)
    const inMemory = batch.filter((id) => isGlyphGeometryLoaded(glyphs[id]))
    const known = new Set(inMemory)
    yield* inMemory.map((id) => glyphs[id]!)
    yield* await loadProjectGlyphGeometries(
      projectId,
      batch.filter((id) => !known.has(id))
    )
  }
}

const measure = async (state: GlobalState, key: string) => {
  const { projectId, fontData } = state
  const map = await getGlyphwikiCompositionMap()
  if (!projectId || !fontData) return null
  const { glyphs: begunGlyphs } = useUnfinishedStore.getState()
  const slotsOf = (glyph: GlyphData) => {
    const character = getGlyphCharacter(glyph)
    return character && isCjkCharacter(character)
      ? listDirectSlots(map, character)
      : []
  }
  // What is open is asked about, so it cannot tell.
  const openIds = new Set(state.editorGlyphIds)
  const finished = Object.values(fontData.glyphs).filter(
    (glyph) =>
      !openIds.has(glyph.id) &&
      !begunGlyphs[glyph.id]?.begun &&
      map.has(getGlyphCharacter(glyph) ?? '') &&
      !isEmptyGlyphToEdit(glyph)
  )
  const pace = createPacer()
  // One that is being drawn is not finished, unless all of the font was changed.
  const untouched = finished.filter(({ id }) => !state.glyphEditTimes[id])
  const isMostlyUntouched =
    untouched.length >= finished.length * (1 - MAX_EDITED_SHARE)
  const ids = pickEvenly(
    isMostlyUntouched ? untouched : finished,
    SAMPLE_COUNT
  ).map(({ id }) => id)
  const samples = new Map<string, FaceSample[]>()
  const drawnCounts = new Map<string, number>()
  let drawnCount = 0
  for await (const glyph of readGlyphs(projectId, ids, fontData)) {
    if (keyOf(useStore.getState()) !== key) return null
    const layers = listMasters(glyph, fontData).filter(
      (layer) => !isBlankLayer(layer)
    )
    if (layers.length > 0) drawnCount += 1
    for (const layer of layers) {
      const id = masterIdOf(layer)
      drawnCounts.set(id, (drawnCounts.get(id) ?? 0) + 1)
      if (layer.componentRefs.length > 0 || mayMissShapes(layer)) continue
      const sample = {
        paths: layer.paths,
        slots: slotsOf(glyph),
        frame: frameOfLayer(layer, fontData),
      }
      const known = samples.get(id)
      if (known) known.push(sample)
      else samples.set(id, [sample])
    }
    await pace()
  }
  const habits: FontHabits = {
    faces: new Map(
      [...samples].flatMap(([id, ofMaster]) => {
        const face = measurePartFace(ofMaster)
        return face ? [[id, face] as const] : []
      })
    ),
    usualMasters: new Set(
      [...drawnCounts]
        .filter(
          ([, count]) =>
            count >= MIN_FACE_SAMPLES && count >= drawnCount * USUAL_SHARE
        )
        .map(([id]) => id)
    ),
  }
  useMeasured.setState({
    measured: {
      key,
      habits,
      editTimes: new Map(ids.map((id) => [id, state.glyphEditTimes[id]])),
    },
  })
  return habits
}

// Looked at once for each version of the font, when it is first asked for.
export const measureFontHabits = (): Promise<FontHabits | null> => {
  const state = useStore.getState()
  const { measured } = useMeasured.getState()
  if (measured && isCurrent(measured, state)) {
    return Promise.resolve(measured.habits)
  }
  const key = keyOf(state)
  if (running?.key === key) return running.habits
  if (measured) useMeasured.setState({ measured: null })
  const habits = measure(state, key)
    .catch((error: unknown) => {
      console.warn(error)
      useMeasured.setState({
        measured: { key, habits: null, editTimes: new Map() },
      })
      return null
    })
    .finally(() => {
      if (running?.habits === habits) running = null
    })
  running = { key, habits }
  return habits
}

// Undefined while it is not known yet, null when it cannot be told.
export const useFontHabits = (glyphId: string | null, isNeeded: boolean) => {
  const key = useStore(keyOf)
  useEffect(() => {
    if (isNeeded) void measureFontHabits()
  }, [glyphId, isNeeded, key])
  return useMeasured(({ measured }) =>
    measured?.key === key ? measured.habits : undefined
  )
}
