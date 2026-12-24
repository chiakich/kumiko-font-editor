import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import type { GlyphData } from '@/domain'
import { listHabitKindsOfFont } from '@/features/common/qualityCheck/wholeFont'
import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import {
  FEWEST_GLYPHS,
  findFaultHabits,
  HABIT_KINDS,
  hasTooFewGlyphs,
  type FaultHabit,
} from '@/lib/qualityCheck/faultHabits'
import type { OutlineFaultKind } from '@/lib/qualityCheck/outlineFaults'
import { useStore, type GlobalState } from '@/store'

interface KnownHabits {
  habits: FaultHabit[]
  // Marked all the same, as whoever works on the font wants it.
  markedKinds: OutlineFaultKind[]
}

// Kept in this browser only, next to the project but not part of the font.
const UI_KEY = 'faultHabits'
const RECOUNT_MS = 1000
const NONE: KnownHabits = { habits: [], markedKinds: [] }

const useHabitStore = create<{
  projectId: string | null
  isCounted: boolean
  known: KnownHabits
}>(() => ({ projectId: null, isCounted: false, known: NONE }))

let saving = Promise.resolve()

const remember = (projectId: string, change: Partial<KnownHabits>) => {
  const { known } = useHabitStore.getState()
  useHabitStore.setState({ known: { ...known, ...change } })
  // Another tab may have saved its own since it was loaded.
  saving = saving
    .then(async () => {
      const stored = await loadKumikoUiValue<KnownHabits>(projectId, UI_KEY)
      const next = { ...NONE, ...stored, ...change }
      await saveKumikoUiValue(projectId, UI_KEY, next)
    })
    .catch(console.warn)
}

export const setHabitMarked = (kind: OutlineFaultKind, isMarked: boolean) => {
  const { projectId, known } = useHabitStore.getState()
  if (!projectId || projectId !== useStore.getState().projectId) return
  const others = known.markedKinds.filter((marked) => marked !== kind)
  remember(projectId, { markedKinds: isMarked ? [...others, kind] : others })
}

const glyphCounts = new WeakMap<Record<string, GlyphData>, number>()

const countGlyphs = (glyphs: Record<string, GlyphData>) => {
  const known = glyphCounts.get(glyphs)
  if (known !== undefined) return known
  const count = Object.keys(glyphs).length
  glyphCounts.set(glyphs, count)
  return count
}

const countUnchanged = ({ fontData, localDirtyGlyphIds }: GlobalState) =>
  fontData ? countGlyphs(fontData.glyphs) - localDirtyGlyphIds.length : 0

const count = async (projectId: string) => {
  const isCurrent = () => useStore.getState().projectId === projectId
  if (useHabitStore.getState().projectId !== projectId) {
    const stored = await saving
      .then(() => loadKumikoUiValue<KnownHabits>(projectId, UI_KEY))
      .catch(() => null)
    if (!isCurrent()) return
    if (useHabitStore.getState().projectId !== projectId) {
      useHabitStore.setState({
        projectId,
        // Good until it is counted again, so that nothing shows for a moment.
        isCounted: stored !== null,
        known: { ...NONE, ...stored },
      })
    }
  }
  const state = useStore.getState()
  const isSmall = hasTooFewGlyphs(
    countUnchanged(state),
    useHabitStore.getState().known.habits
  )
  const kinds =
    state.fontData && !isSmall
      ? await listHabitKindsOfFont(state.fontData, state.localDirtyGlyphIds)
      : []
  if (!isCurrent()) return
  const { habits } = useHabitStore.getState().known
  const found = findFaultHabits(kinds, habits)
  if (JSON.stringify(found) !== JSON.stringify(habits)) {
    remember(projectId, { habits: found })
  } else if (!useHabitStore.getState().isCounted) {
    remember(projectId, {})
  }
  useHabitStore.setState({ isCounted: true })
}

let counting = Promise.resolve()
let countedFor = ''

const requestCount = (projectId: string, key: string) => {
  if (countedFor === key) return
  countedFor = key
  counting = counting
    .then(() => count(projectId))
    .catch((error) => {
      console.warn(error)
      // Rather a mark too many than none for good.
      if (useStore.getState().projectId === projectId) {
        useHabitStore.setState(({ known, projectId: knownId }) => ({
          projectId,
          isCounted: true,
          known: knownId === projectId ? known : NONE,
        }))
      }
    })
}

export interface FaultHabits {
  isCounting: boolean
  habits: FaultHabit[]
  markedKinds: OutlineFaultKind[]
  // What must not be marked now, which is everything in doubt while counting.
  quietKinds: OutlineFaultKind[]
}

const SETTLED: FaultHabits = { isCounting: false, ...NONE, quietKinds: [] }
const COUNTING: FaultHabits = {
  isCounting: true,
  ...NONE,
  quietKinds: HABIT_KINDS,
}

// Counts nothing before something asks that is in doubt.
export const useFaultHabits = (isNeeded: boolean): FaultHabits => {
  const projectId = useStore((state) => state.projectId)
  const loadCount = useStore((state) => state.projectLoadCount)
  const changedIds = useStore((state) => state.localDirtyGlyphIds)
  const isSettled = useStore(
    (state) => !isNeeded || countUnchanged(state) < FEWEST_GLYPHS
  )
  const { projectId: knownId, isCounted, known } = useHabitStore()
  const isKnown = knownId === projectId && isCounted

  useEffect(() => {
    if (isSettled || !projectId) return
    const key = [projectId, loadCount, ...changedIds].join()
    const timer = setTimeout(
      () => requestCount(projectId, key),
      isKnown ? RECOUNT_MS : 0
    )
    return () => clearTimeout(timer)
  }, [changedIds, isKnown, isSettled, loadCount, projectId])

  return useMemo(() => {
    if (isSettled || !projectId) return SETTLED
    if (!isKnown) return COUNTING
    return {
      isCounting: false,
      ...known,
      quietKinds: known.habits
        .map(({ kind }) => kind)
        .filter((kind) => !known.markedKinds.includes(kind)),
    }
  }, [isKnown, isSettled, known, projectId])
}
