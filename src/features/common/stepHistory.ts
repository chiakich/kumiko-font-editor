import { toaster as mainToaster } from '@/components/ui/toaster'
import { activeLayer, type GlyphData } from '@/domain'
import i18n from '@/i18n'
import { keepExisting } from '@/lib/curves/editGlyphCurves'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { useStore } from '@/store'
import {
  readHistoryPlace,
  readNextStep,
  showStepLayer,
  type NextStep,
} from '@/store/history'

type Direction = 'undo' | 'redo'

interface HistoryView {
  toaster: typeof mainToaster
  onOpenGlyph: (isInLine: boolean) => void
}

const NAMED_GLYPHS = 3
const NOTE_MS = 6000

const NO_VIEW: HistoryView = { toaster: mainToaster, onOpenGlyph: () => {} }
let view = NO_VIEW
let note: { source: HistoryView['toaster']; id: string } | null = null
// The step that was named, and where it was: there, the next press takes it.
let announced: { entry: object; place: string } | null = null

const dropNote = () => {
  if (note) note.source.dismiss(note.id)
  note = null
}

const say = (toast: Parameters<HistoryView['toaster']['create']>[0]) => {
  dropNote()
  const { toaster: source } = view
  note = { source, id: source.create({ duration: NOTE_MS, ...toast }) }
}

// The editor tells where its notes go and how it brings a glyph into sight.
export const setHistoryView = (next: HistoryView) => {
  view = next
  return () => {
    dropNote()
    if (view === next) view = NO_VIEW
  }
}

useStore.temporal.subscribe(({ pastStates }, previous) => {
  // The named step is not the next one any more.
  if (announced && pastStates !== previous.pastStates) {
    announced = null
    dropNote()
  }
})

const keyOfPlace = () =>
  Object.values(readHistoryPlace(useStore.getState())).join()

const nameOf = (glyph: GlyphData) =>
  i18n.t('history.quoted', {
    name: getGlyphDisplayCharacter(glyph) || glyph.name,
  })

const nameStep = ({ glyphs, project }: NextStep) => {
  if (project) return i18n.t(`history.project.${project}`)
  // Renaming takes one glyph away and adds another.
  const names = [...new Set(glyphs.map(({ glyph }) => nameOf(glyph)))]
  const shown = names.slice(0, NAMED_GLYPHS).join(i18n.t('history.separator'))
  return names.length > NAMED_GLYPHS
    ? i18n.t('history.manyGlyphs', { names: shown, count: names.length })
    : shown
}

const isInSight = ({ glyphs, place }: NextStep) => {
  const now = readHistoryPlace(useStore.getState())
  return (
    (glyphs.length === 1 && glyphs[0]!.id === now.glyphId) ||
    (place?.view === now.view &&
      (now.view !== 'editor' || place.glyphId === now.glyphId))
  )
}

// A glyph that the step adds or takes away cannot be looked at both times.
const findGlyphToOpen = ({ glyphs, kind, place }: NextStep) => {
  const { fontData, workspaceView } = useStore.getState()
  if (workspaceView !== 'editor' || kind !== 'changed') return null
  const { id } =
    glyphs.length === 1
      ? glyphs[0]!
      : (glyphs.find((glyph) => glyph.id === place?.glyphId) ?? {})
  return fontData?.glyphs[id ?? ''] ?? null
}

const openGlyph = (glyph: GlyphData) => {
  const state = useStore.getState()
  const index = state.editorGlyphIds.indexOf(glyph.id)
  if (index >= 0) {
    state.setEditorActiveGlyphIndex(index)
  } else {
    state.setEditorTextState(
      getGlyphDisplayCharacter(glyph) ?? '',
      [glyph.id],
      1,
      0
    )
  }
  view.onOpenGlyph(index >= 0)
}

const offerWayBack = () => {
  const {
    fontData,
    editorText,
    editorGlyphIds,
    editorTextCursorIndex,
    editorActiveGlyphIndex,
  } = useStore.getState()
  const from = fontData?.glyphs[editorGlyphIds[editorActiveGlyphIndex] ?? '']
  if (!from) return undefined
  return {
    label: i18n.t('history.back', { name: nameOf(from) }),
    onClick: () => {
      const state = useStore.getState()
      if (!editorGlyphIds.every((id) => state.fontData?.glyphs[id])) return
      const isInLine = editorGlyphIds.join() === state.editorGlyphIds.join()
      state.setEditorTextState(
        editorText,
        editorGlyphIds,
        editorTextCursorIndex,
        editorActiveGlyphIndex
      )
      view.onOpenGlyph(isInLine)
    },
  }
}

const announce = (step: Direction, next: NextStep) => {
  const glyph = findGlyphToOpen(next)
  const wayBack = glyph ? offerWayBack() : undefined
  if (glyph) {
    openGlyph(glyph)
    useStore.setState((state) => showStepLayer(state, next.entry))
  }
  announced = { entry: next.entry, place: keyOfPlace() }
  say({
    title: i18n.t(`history.${step}.${next.kind}`, { what: nameStep(next) }),
    description: i18n.t(`history.${step}.${glyph ? 'opened' : 'again'}`),
    type: 'info',
    action: wayBack,
  })
}

const dropVanishedSelection = () => {
  const state = useStore.getState()
  const { fontData, selectedGlyphId, selectedNodeIds, selectedSegment } = state
  const glyph = fontData?.glyphs[selectedGlyphId ?? '']
  const kept = keepExisting(
    { nodeIds: selectedNodeIds, segment: selectedSegment },
    glyph ? activeLayer(glyph).paths : []
  )
  if (kept.nodeIds.length < selectedNodeIds.length) {
    state.setSelectedNodeIds(kept.nodeIds)
  }
  if (kept.segment !== selectedSegment) state.setSelectedSegment(null)
}

const takeStep = (step: Direction, next: NextStep | null) => {
  const wasAnnounced = announced !== null
  const { workspaceView, fontData } = useStore.getState()
  const { glyphId } = readHistoryPlace(useStore.getState())
  const glyphIdsOf = () =>
    Object.keys(useStore.getState().fontData?.glyphs ?? {}).join('\0')
  const before = glyphIdsOf()
  useStore.temporal.getState()[step]()
  dropVanishedSelection()
  if (workspaceView === 'overview' || glyphIdsOf() !== before) {
    useStore.getState().refreshFilteredGlyphList()
  }
  if (!next || !fontData) return
  const isOutOfSight = next.project
    ? wasAnnounced || workspaceView === 'overview'
    : next.glyphs.some(({ id }) => id !== glyphId)
  if (isOutOfSight) {
    say({
      title: i18n.t(`history.${step}.done`, { what: nameStep(next) }),
      type: 'info',
    })
  } else {
    dropNote()
  }
}

export const stepHistory = (step: Direction) => {
  const { outlinePreview, setOutlinePreview } = useStore.getState()
  if (outlinePreview) {
    setOutlinePreview(null)
    // What is on screen is undone first.
    if (step === 'undo') return
  }
  const next = readNextStep(useStore.temporal, step)
  const isAnnounced =
    announced?.entry === next?.entry && announced?.place === keyOfPlace()
  if (next && !isAnnounced && !isInSight(next)) {
    announce(step, next)
  } else {
    takeStep(step, next)
  }
}
