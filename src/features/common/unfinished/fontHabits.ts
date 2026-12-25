import { useEffect } from 'react'
import { create } from 'zustand'
import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { useUnfinishedStore } from '@/features/common/unfinished/unfinishedStore'
import { listDirectSlots, type PartFace } from '@/lib/components/missingParts'
import {
  joinInkHabits,
  measureSampleInk,
  type InkHabits,
} from '@/lib/components/partInk'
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
import { whenIdle } from '@/lib/whenIdle'
import { createPacer } from '@/lib/yieldToPage'
import { useStore, type GlobalState } from '@/store'

const SAMPLE_COUNT = 600
// Fewer do not tell which masters a character of the font has.
const MIN_USUAL_SAMPLES = 10
// More finished characters tell more, so they are looked at again.
const STEPS = [MIN_USUAL_SAMPLES, MIN_FACE_SAMPLES, 200, SAMPLE_COUNT]
const GLYPHS_PER_LOAD = 100
const USUAL_SHARE = 0.9
// All characters of the font were scaled or moved, for example.
const MAX_EDITED_SHARE = 0.1

interface Measured {
  key: string
  habits: FontHabits | null
  editTimes: ReadonlyMap<string, number | undefined>
  map: CompositionMap | null
  settledCount: number
}

const useMeasured = create<{ measured: Measured | null }>(() => ({
  measured: null,
}))
type CompositionMap = Awaited<ReturnType<typeof getGlyphwikiCompositionMap>>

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

// Half-drawn ones that nothing is known about pass too: some are expected.
const createIsFinished = (state: GlobalState, map: CompositionMap) => {
  const { glyphs } = useUnfinishedStore.getState()
  // What is open is asked about, so it cannot tell.
  const openIds = new Set(state.editorGlyphIds)
  return (glyph: GlyphData | undefined) => {
    if (!glyph || openIds.has(glyph.id)) return false
    const { lacks, isFinished } = glyphs[glyph.id] ?? {}
    return (
      (isFinished || !lacks?.length) &&
      map.has(getGlyphCharacter(glyph) ?? '') &&
      !isEmptyGlyphToEdit(glyph)
    )
  }
}

const countSettled = () =>
  Object.values(useUnfinishedStore.getState().glyphs).filter(
    ({ isFinished }) => isFinished
  ).length

const countSteps = (count: number) =>
  STEPS.filter((step) => count >= step).length

const canTellMore = (
  { editTimes, map, settledCount }: Measured,
  state: GlobalState
) => {
  // Someone said that so many are meant to be as they are.
  const newlySettled = Math.abs(countSettled() - settledCount)
  if (map && newlySettled > editTimes.size * MAX_EDITED_SHARE) return true
  const steps = countSteps(editTimes.size)
  if (!map || steps === STEPS.length) return false
  const isFinished = createIsFinished(state, map)
  // All of them were samples, so the others were finished since.
  const added = Object.keys(state.glyphEditTimes).filter(
    (id) => !editTimes.has(id) && isFinished(state.fontData?.glyphs[id])
  )
  return countSteps(editTimes.size + added.length) > steps
}

const pickEvenly = <T>(items: T[], count: number) => {
  const step = Math.max(1, items.length / count)
  return Array.from(
    { length: Math.min(count, items.length) },
    (_, index) => items[Math.floor(index * step)]!
  )
}

export const readGlyphs = async function* (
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
  const slotsOf = (character: string) =>
    isCjkCharacter(character) ? listDirectSlots(map, character) : []
  const pace = createPacer()
  const settledCount = countSettled()
  const finished = Object.values(fontData.glyphs).filter(
    createIsFinished(state, map)
  )
  const ids = pickEvenly(finished, SAMPLE_COUNT).map(({ id }) => id)
  const samples = new Map<string, (FaceSample & { character: string })[]>()
  const drawnCounts = new Map<string, number>()
  let drawnCount = 0
  for await (const glyph of readGlyphs(projectId, ids, fontData)) {
    if (keyOf(useStore.getState()) !== key) return null
    const layers = listMasters(glyph, fontData).filter(
      (layer) => !isBlankLayer(layer)
    )
    const character = getGlyphCharacter(glyph) ?? ''
    if (layers.length > 0) drawnCount += 1
    for (const layer of layers) {
      const id = masterIdOf(layer)
      drawnCounts.set(id, (drawnCounts.get(id) ?? 0) + 1)
      if (layer.componentRefs.length > 0 || mayMissShapes(layer)) continue
      const sample = {
        character,
        paths: layer.paths,
        slots: slotsOf(character),
        frame: frameOfLayer(layer, fontData),
      }
      const known = samples.get(id)
      if (known) known.push(sample)
      else samples.set(id, [sample])
    }
    await pace()
  }
  const faces = new Map<string, PartFace>()
  const inks = new Map<string, InkHabits>()
  for (const [id, ofMaster] of samples) {
    const face = measurePartFace(ofMaster)
    if (!face) continue
    faces.set(id, face)
    const measured: InkHabits[] = []
    for (const sample of ofMaster) {
      if (sample.slots.length > 0) measured.push(measureSampleInk(sample, face))
      await pace()
    }
    const ofFont = joinInkHabits(measured)
    if (ofFont) inks.set(id, ofFont)
  }
  if (keyOf(useStore.getState()) !== key) return null
  const habits: FontHabits = {
    faces,
    inks,
    usualMasters: new Set(
      [...drawnCounts]
        .filter(
          ([, count]) =>
            count >= MIN_USUAL_SAMPLES && count >= drawnCount * USUAL_SHARE
        )
        .map(([id]) => id)
    ),
  }
  useMeasured.setState({
    measured: {
      key,
      habits,
      editTimes: new Map(ids.map((id) => [id, state.glyphEditTimes[id]])),
      map,
      settledCount,
    },
  })
  return habits
}

const startMeasuring = (state: GlobalState, key: string) => {
  const habits = measure(state, key)
    .catch((error: unknown) => {
      console.warn(error)
      useMeasured.setState({
        measured: {
          key,
          habits: null,
          editTimes: new Map(),
          map: null,
          settledCount: 0,
        },
      })
      return null
    })
    .finally(() => {
      if (running?.habits === habits) running = null
    })
  running = { key, habits }
  return habits
}

let hasPlan = false
const planMeasuring = () => {
  if (hasPlan) return
  hasPlan = true
  whenIdle(() => {
    hasPlan = false
    const state = useStore.getState()
    const { measured } = useMeasured.getState()
    if (!running && measured && canTellMore(measured, state)) {
      void startMeasuring(state, keyOf(state))
    }
  })
}

// Looked at once for each version of the font, when it is first asked for, and
// again when there is much more to learn from.
export const measureFontHabits = (): Promise<FontHabits | null> => {
  const state = useStore.getState()
  const { measured } = useMeasured.getState()
  if (measured && isCurrent(measured, state)) {
    if (canTellMore(measured, state)) planMeasuring()
    return Promise.resolve(measured.habits)
  }
  const key = keyOf(state)
  if (running?.key === key) return running.habits
  if (measured) useMeasured.setState({ measured: null })
  return startMeasuring(state, key)
}

// Calls back when more is known about the same version of the font.
export const watchFontHabits = (onChange: () => void) =>
  useMeasured.subscribe(({ measured }, { measured: before }) => {
    if (measured && before?.key === measured.key) onChange()
  })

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
