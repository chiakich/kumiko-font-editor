import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  readPlacedParts,
  writePlacedParts,
} from '@/features/common/unfinished/placedParts'
import { followCopies } from '@/features/common/unfinished/masterCopies'
import {
  measureFontHabits,
  readGlyphs,
  watchFontHabits,
} from '@/features/common/unfinished/fontHabits'
import {
  keepBegunGlyphs,
  loadBegunGlyphs,
  showBegunGlyphs,
  useUnfinishedStore,
  type BegunGlyph,
  type BegunGlyphs,
} from '@/features/common/unfinished/unfinishedStore'
import { listDirectSlots } from '@/lib/components/missingParts'
import { judgeGlyph, type FontHabits } from '@/lib/components/unfinishedLayers'
import {
  isEmptyGlyphToEdit,
  isMeantToBeDrawn,
} from '@/lib/glyph/glyphBlankness'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphwikiCompositionMap } from '@/lib/glyph/glyphwikiComposition'
import { createPacer } from '@/lib/yieldToPage'
import { useStore, type GlobalState } from '@/store'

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
  { font, habits }: { font: FontData; habits: FontHabits | null },
  projectId: string,
  known: BegunGlyph | undefined
): Promise<{ judged: BegunGlyph; completeLayerIds: string[] }> => {
  if (!isMeantToBeDrawn(glyph)) return { judged: {}, completeLayerIds: [] }
  const { begun, lacks, completeLayerIds } = judgeGlyph({
    before,
    glyph,
    font,
    character: getGlyphCharacter(glyph) ?? '',
    slots: await listSlots(glyph),
    habits,
    begun: known?.begun,
    copies: known?.copies,
    placed: (layerId) => {
      const parts = readPlacedParts(projectId, glyph.id, layerId)
      return (
        parts && new Map([...parts].map(([box, { pathIds }]) => [box, pathIds]))
      )
    },
  })
  const layerIds = Object.keys(begun)
  return {
    completeLayerIds,
    judged: {
      ...(layerIds.length > 0
        ? { begun, ...readPlaced(projectId, glyph.id, layerIds) }
        : {}),
      ...(layerIds.length > 0 || lacks.length > 0 ? { lacks } : {}),
    },
  }
}

// How the layers were that were not begun here, for as long as the page lives.
type Origins = Map<string, GlyphData>

const originOf = (before: GlyphData, known: BegunGlyph | undefined) =>
  known?.begun && before.layers
    ? {
        ...before,
        layers: Object.fromEntries(
          Object.entries(before.layers).filter(([id]) => !known.begun![id])
        ),
      }
    : before

const withCompleteLayers = (
  origin: GlyphData,
  { layers = {} }: GlyphData,
  completeLayerIds: string[]
): GlyphData => ({
  ...origin,
  layers: {
    ...origin.layers,
    ...Object.fromEntries(completeLayerIds.map((id) => [id, layers[id]!])),
  },
})

const isSameGlyph = (left: GlyphData, right: GlyphData) =>
  left.layers || right.layers
    ? left.layers === right.layers
    : left.unicodes?.join() === right.unicodes?.join()

// Glyphs that go on under another name, by their new one.
const listFormerIds = (
  before: FontData,
  now: FontData,
  editedIds: string[]
) => {
  const added = editedIds.filter((id) => now.glyphs[id] && !before.glyphs[id])
  if (added.length === 0) return new Map<string, string>()
  const gone = Object.values(before.glyphs).filter(({ id }) => !now.glyphs[id])
  return new Map(
    added.flatMap((id) => {
      const former = gone.find((glyph) => isSameGlyph(glyph, now.glyphs[id]!))
      return former ? [[id, former.id] as const] : []
    })
  )
}

const movePlacedParts = (
  projectId: string,
  formerId: string,
  { id, layers = {} }: GlyphData
) => {
  for (const layerId of Object.keys(layers)) {
    const parts = readPlacedParts(projectId, formerId, layerId)
    if (parts) writePlacedParts([projectId, id, layerId], parts)
  }
}

const judgeEdits = async (
  before: Seen,
  { projectId, fontData, glyphEditTimes }: GlobalState,
  origins: Origins
) => {
  if (!projectId || !fontData || !before.fontData) return
  const pace = createPacer()
  const shown = useUnfinishedStore.getState()
  const known =
    shown.projectId === projectId
      ? shown.glyphs
      : ((await loadBegunGlyphs(projectId)) ?? {})
  // A master can be copied while others are judged.
  const copiesOf = (glyphId: string) => {
    const now = useUnfinishedStore.getState()
    const glyphs = now.projectId === projectId ? now.glyphs : known
    return glyphs[glyphId]?.copies
  }
  const changes: BegunGlyphs = {}
  const editedIds = Object.keys(glyphEditTimes).filter(
    (id) => glyphEditTimes[id] !== before.glyphEditTimes[id]
  )
  if (editedIds.length === 0) return
  const formerIds = listFormerIds(before.fontData, fontData, editedIds)
  const habits = await measureFontHabits()
  const judgedIds: Array<[id: string, formerId: string]> = []
  for (const id of editedIds) {
    const glyph = fontData.glyphs[id]
    const formerId = formerIds.get(id) ?? id
    const glyphBefore = before.fontData.glyphs[formerId]
    if (!glyph || glyph === glyphBefore) continue
    const knownGlyph = known[formerId]
    if (!isGlyphGeometryLoaded(glyph)) {
      if (formerId !== id && knownGlyph) changes[id] = knownGlyph
      continue
    }
    if (formerId !== id) movePlacedParts(projectId, formerId, glyph)
    const origin =
      origins.get(formerId) ??
      (glyphBefore ? originOf(glyphBefore, knownGlyph) : undefined)
    const { judged, completeLayerIds } = await judge(
      { before: origin, glyph },
      { font: fontData, habits },
      projectId,
      { ...knownGlyph, copies: copiesOf(formerId) }
    )
    origins.set(
      id,
      withCompleteLayers(
        origin ?? originOf(glyph, judged),
        glyph,
        completeLayerIds
      )
    )
    if (formerId !== id && knownGlyph?.isFinished) judged.isFinished = true
    changes[id] = judged
    judgedIds.push([id, formerId])
    await pace()
  }
  for (const [id, formerId] of judgedIds) {
    const copies = copiesOf(formerId)
    if (copies) changes[id]!.copies = copies
    else if (!known[formerId] && !changes[id]!.begun) delete changes[id]
  }
  keepBegunGlyphs(projectId, changes)
}

// Whether it still lacks something: a pull can bring the rest.
const lookAgain = async (
  known: BegunGlyphs,
  { projectId, projectLoadCount }: GlobalState
) => {
  const { glyphs = {} } = useStore.getState().fontData ?? {}
  const ids = Object.keys(known).filter(
    (id) =>
      (known[id]!.begun || known[id]!.copies) &&
      glyphs[id] &&
      !isEmptyGlyphToEdit(glyphs[id])
  )
  if (ids.length === 0) return
  const habits = await measureFontHabits()
  const { fontData } = useStore.getState()
  if (!projectId || !fontData) return
  const pace = createPacer()
  const changes: BegunGlyphs = {}
  for await (const glyph of readGlyphs(projectId, ids, fontData)) {
    const before = known[glyph.id]
    if (!before) continue
    const { judged } = await judge(
      { before: undefined, glyph },
      { font: fontData, habits },
      projectId,
      before
    )
    changes[glyph.id] = { ...before, lacks: judged.lacks ?? [] }
    await pace()
  }
  const state = useStore.getState()
  if (
    state.projectId !== projectId ||
    state.projectLoadCount !== projectLoadCount
  ) {
    return
  }
  // Edited since, which is judged by itself.
  const { glyphs: shown } = useUnfinishedStore.getState()
  // Another version of the project may still lack it, so nothing is saved.
  showBegunGlyphs(
    projectId,
    Object.fromEntries(
      Object.entries(changes).filter(([id]) => shown[id] === known[id])
    )
  )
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
  const origins: Origins = new Map()
  const enqueue = (task: () => Promise<void>) => {
    work = work.then(task).catch(console.warn)
  }
  const settle = (now = useStore.getState()) => {
    clearTimeout(timer)
    const from = before
    before = null
    if (!from) return
    enqueue(() => judgeEdits(from, now, origins))
  }
  enqueue(() => open(useStore.getState()))
  const stopHabits = watchFontHabits(() =>
    enqueue(() =>
      lookAgain(useUnfinishedStore.getState().glyphs, useStore.getState())
    )
  )
  const unsubscribe = useStore.subscribe((state, previous) => {
    followCopies(state, previous)
    if (
      state.projectId !== previous.projectId ||
      state.projectLoadCount !== previous.projectLoadCount
    ) {
      settle(previous)
      if (state.projectId !== previous.projectId) {
        useUnfinishedStore.setState({ projectId: state.projectId, glyphs: {} })
      }
      enqueue(() => {
        origins.clear()
        return open(state)
      })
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
    stopHabits()
    settle()
  }
}
