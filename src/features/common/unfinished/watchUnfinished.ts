import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  readPlacedParts,
  writePlacedParts,
} from '@/features/common/unfinished/placedParts'
import {
  keepBegunGlyphs,
  loadBegunGlyphs,
  showBegunGlyphs,
  useUnfinishedStore,
  type BegunGlyph,
  type BegunGlyphs,
} from '@/features/common/unfinished/unfinishedStore'
import { listDirectSlots } from '@/lib/components/missingParts'
import { judgeGlyph } from '@/lib/components/unfinishedLayers'
import { isMeantToBeDrawn } from '@/lib/glyph/glyphBlankness'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphwikiCompositionMap } from '@/lib/glyph/glyphwikiComposition'
import { loadProjectGlyphGeometries } from '@/lib/project/projectRepository'
import { createPacer } from '@/lib/yieldToPage'
import { useStore, type GlobalState } from '@/store'

const GLYPHS_PER_LOAD = 200

type Seen = Pick<GlobalState, 'fontData' | 'glyphEditTimes'>

interface Edit {
  before: GlyphData | undefined
  glyph: GlyphData
}

const listSlots = async (glyph: GlyphData) => {
  const character = getGlyphCharacter(glyph)
  if (!character || !isCjkCharacter(character)) return []
  const map = await getGlyphwikiCompositionMap().catch(() => null)
  return map ? listDirectSlots(map, character) : []
}

const readPlaced = (projectId: string, glyphId: string, layerIds: string[]) => {
  const placed = layerIds.flatMap((layerId) => {
    const parts = readPlacedParts(projectId, glyphId, layerId)
    return parts ? [[layerId, Object.fromEntries(parts)] as const] : []
  })
  return placed.length > 0 ? { placed: Object.fromEntries(placed) } : {}
}

const judge = async (
  { before, glyph }: Edit,
  font: FontData,
  projectId: string,
  known: BegunGlyph | undefined
): Promise<BegunGlyph> => {
  if (!isMeantToBeDrawn(glyph)) return {}
  const { begun, lacks } = judgeGlyph({
    before,
    glyph,
    font,
    slots: await listSlots(glyph),
    begun: known?.begun,
    placed: (layerId) => {
      const parts = readPlacedParts(projectId, glyph.id, layerId)
      return (
        parts && new Map([...parts].map(([box, { pathIds }]) => [box, pathIds]))
      )
    },
  })
  const layerIds = Object.keys(begun)
  return layerIds.length > 0
    ? { begun, lacks, ...readPlaced(projectId, glyph.id, layerIds) }
    : {}
}

// A glyph under another name keeps what was said about it.
const findFormerId = (
  { layers }: GlyphData,
  before: FontData,
  now: FontData,
  known: BegunGlyphs
) =>
  Object.keys(known).find(
    (id) => !now.glyphs[id] && layers && before.glyphs[id]?.layers === layers
  )

const judgeEdits = async (
  before: Seen,
  { projectId, fontData, glyphEditTimes }: GlobalState
) => {
  if (!projectId || !fontData || !before.fontData) return
  const pace = createPacer()
  const shown = useUnfinishedStore.getState()
  const known =
    shown.projectId === projectId
      ? shown.glyphs
      : ((await loadBegunGlyphs(projectId)) ?? {})
  const changes: BegunGlyphs = {}
  for (const id in glyphEditTimes) {
    const glyph = fontData.glyphs[id]
    const glyphBefore = before.fontData.glyphs[id]
    if (
      !glyph ||
      !isGlyphGeometryLoaded(glyph) ||
      glyph === glyphBefore ||
      glyphEditTimes[id] === before.glyphEditTimes[id]
    ) {
      continue
    }
    const formerId = glyphBefore
      ? undefined
      : findFormerId(glyph, before.fontData, fontData, known)
    const knownGlyph = known[formerId ?? id]
    const judged = await judge(
      { before: glyphBefore, glyph },
      fontData,
      projectId,
      knownGlyph
    )
    // Someone may have said so while it was looked at.
    const latest = useUnfinishedStore.getState()
    const { isFinished } =
      (latest.projectId === projectId ? latest.glyphs : known)[
        formerId ?? id
      ] ?? {}
    if (isFinished) judged.isFinished = isFinished
    if (knownGlyph || judged.begun) changes[id] = judged
    await pace()
  }
  keepBegunGlyphs(projectId, changes)
}

// Whether it still lacks something: a pull can bring the rest.
const lookAgain = async (
  known: BegunGlyphs,
  { projectId, projectLoadCount }: GlobalState
) => {
  const ids = Object.keys(known).filter((id) => known[id]!.lacks?.length)
  const pace = createPacer()
  for (let start = 0; start < ids.length; start += GLYPHS_PER_LOAD) {
    const batch = ids.slice(start, start + GLYPHS_PER_LOAD)
    const stored = await loadProjectGlyphGeometries(projectId!, batch)
    const changes: BegunGlyphs = {}
    for (const glyph of stored) {
      const state = useStore.getState()
      if (
        state.projectId !== projectId ||
        state.projectLoadCount !== projectLoadCount
      ) {
        return
      }
      const before = known[glyph.id]
      const { glyphs } = useUnfinishedStore.getState()
      // Edited since, which is judged by itself.
      if (!before || glyphs[glyph.id] !== before || !state.fontData) continue
      const { lacks = [] } = await judge(
        { before: glyph, glyph },
        state.fontData,
        projectId!,
        before
      )
      changes[glyph.id] = { ...before, lacks }
      await pace()
    }
    // Another version of the project may still lack it, so nothing is saved.
    showBegunGlyphs(projectId!, changes)
  }
}

const open = async (state: GlobalState) => {
  const { projectId, projectLoadCount } = state
  if (!projectId) return
  const known = (await loadBegunGlyphs(projectId)) ?? {}
  if (useStore.getState().projectLoadCount !== projectLoadCount) return
  for (const [glyphId, { placed = {} }] of Object.entries(known)) {
    for (const [layerId, parts] of Object.entries(placed)) {
      if (!readPlacedParts(projectId, glyphId, layerId)?.size) {
        writePlacedParts(
          [projectId, glyphId, layerId],
          new Map(Object.entries(parts))
        )
      }
    }
  }
  useUnfinishedStore.setState({ projectId, glyphs: known })
  await lookAgain(known, state)
}

// Follows every edit, so it only remembers where it was until a pause.
export const watchUnfinished = (quietMs = 400) => {
  let work = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  let before: Seen | null = null
  const enqueue = (task: () => Promise<void>) => {
    work = work.then(task).catch(console.warn)
  }
  const settle = (now = useStore.getState()) => {
    clearTimeout(timer)
    const from = before
    before = null
    if (!from) return
    enqueue(() => judgeEdits(from, now))
  }
  enqueue(() => open(useStore.getState()))
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (
      state.projectId !== previous.projectId ||
      state.projectLoadCount !== previous.projectLoadCount
    ) {
      settle(previous)
      if (state.projectId !== previous.projectId) {
        useUnfinishedStore.setState({ projectId: state.projectId, glyphs: {} })
      }
      enqueue(() => open(state))
    } else if (
      state.glyphEditTimes !== previous.glyphEditTimes &&
      state.fontData !== previous.fontData
    ) {
      before ??= {
        fontData: previous.fontData,
        glyphEditTimes: previous.glyphEditTimes,
      }
      clearTimeout(timer)
      timer = setTimeout(() => settle(), quietMs)
    }
  })
  return () => {
    unsubscribe()
    settle()
  }
}
