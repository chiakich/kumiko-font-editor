import { toaster as mainToaster } from '@/components/ui/toaster'
import { activeLayer, type GlyphData, type KerningPair } from '@/domain'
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

interface Action {
  label: string
  onClick: () => void
}

interface HistoryView {
  toaster: typeof mainToaster
  onOpenGlyph: (isInLine: boolean) => void
}

const NAMED_GLYPHS = 3
const NOTE_MS = 6000
const SAME_NOTE_MS = 1000
// Quick taps go on for a moment after the note has come up.
const READ_MS = 700

const NO_VIEW: HistoryView = { toaster: mainToaster, onOpenGlyph: () => {} }
let view = NO_VIEW
let note: {
  source: HistoryView['toaster']
  id: string
  title: string
  action?: Action
  saidAt: number
} | null = null
// The step that was named, and where it was: there, the next press takes it.
let announced: { entry: object; place: string; at: number } | null = null
// From where the glyph of a named step was opened.
let wayBack: {
  place: string
  glyphIds: string[]
  // What was looked at, as keyOfView.
  from: string
  action: Action
} | null = null
let isStepping = false

let isKeyHeld = false
if (typeof window !== 'undefined') {
  // Also a held Enter presses a button again and again.
  window.addEventListener(
    'keydown',
    ({ repeat }) => {
      isKeyHeld = repeat
    },
    true
  )
  // A Mac sends no keyup for a letter while Command is down.
  for (const type of ['keyup', 'pointerdown']) {
    window.addEventListener(type, () => (isKeyHeld = false), true)
  }
}

const dropNote = () => {
  if (note) note.source.dismiss(note.id)
  note = null
}

const say = (toast: {
  title: string
  description?: string
  action?: Action
}) => {
  const { title, action } = toast
  // It would flicker while a held key goes back through one glyph.
  if (
    action &&
    note?.action === action &&
    note.title === title &&
    Date.now() - note.saidAt < SAME_NOTE_MS
  ) {
    return
  }
  dropNote()
  const { toaster: source } = view
  const id = source.create({ duration: NOTE_MS, type: 'info', ...toast })
  note = { source, id, title, action, saidAt: Date.now() }
}

const dropWayBack = () => {
  if (wayBack && note?.action === wayBack.action) dropNote()
  wayBack = null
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
  if (isStepping || pastStates === previous.pastStates) return
  dropWayBack()
  // The named step is not the next one any more.
  if (announced) dropNote()
  announced = null
})

const keyOfPlace = () =>
  Object.values(readHistoryPlace(useStore.getState())).join()

// Somewhere else, or back again on one's own, there is no way back to offer.
useStore.subscribe(() => {
  if (wayBack && !isStepping && wayBack.place !== keyOfPlace()) dropWayBack()
})

const keyOfView = () => {
  const { selectedGlyphId, activeMasterId, selectedLayerId } =
    useStore.getState()
  return [selectedGlyphId, activeMasterId, selectedLayerId].join()
}

const nameOf = (glyph: GlyphData) =>
  i18n.t('history.quoted', {
    name: getGlyphDisplayCharacter(glyph) || glyph.name,
  })

const nameSelector = (selector: KerningPair['left']) => {
  const { fontData } = useStore.getState()
  if (selector.kind === 'glyph') {
    const glyph = fontData?.glyphs[selector.glyph]
    return glyph
      ? getGlyphDisplayCharacter(glyph) || glyph.name
      : selector.glyph
  }
  const { classId } = selector
  const group = fontData?.kerningGroups?.find(({ id, name }) =>
    [id, name, `@${name}`].includes(classId)
  )
  return `@${(group?.name ?? classId).replace(/^@/, '')}`
}

const namePairs = (pairs: KerningPair[]) => {
  const [{ left, right }] = pairs as [KerningPair]
  return i18n.t(pairs.length > 1 ? 'history.kerningPairs' : 'history.kerning', {
    left: nameSelector(left),
    right: nameSelector(right),
    count: pairs.length,
  })
}

const nameStep = ({ glyphs, pairs, project }: NextStep) => {
  if (project === 'kerning' && pairs.length > 0) return namePairs(pairs)
  if (project) return i18n.t(`history.project.${project}`)
  // Renaming takes one glyph away and adds another.
  const names = [...new Set(glyphs.map(({ glyph }) => nameOf(glyph)))]
  const shown = names.slice(0, NAMED_GLYPHS).join(i18n.t('history.separator'))
  return names.length > NAMED_GLYPHS
    ? i18n.t('history.manyGlyphs', { names: shown, count: names.length })
    : shown
}

const isOnCanvas = ({ glyphs, kind }: NextStep) => {
  const { view, glyphId } = readHistoryPlace(useStore.getState())
  return (
    view === 'editor' &&
    kind === 'changed' &&
    glyphs.length > 0 &&
    glyphs.every(({ id }) => id === glyphId)
  )
}

// Whether it can be taken without being named before.
const isExpected = (next: NextStep) => {
  if (isOnCanvas(next)) return true
  const now = readHistoryPlace(useStore.getState())
  // A held key goes on only through what is seen to change.
  if (isKeyHeld || next.place?.view !== now.view) return false
  return (
    now.view !== 'editor' ||
    (next.place.glyphId === now.glyphId &&
      !next.removedIds.includes(now.glyphId ?? ''))
  )
}

// A glyph that the step adds or takes away cannot be looked at both times.
const findGlyphToOpen = ({ glyphs, kind, place }: NextStep) => {
  const { fontData } = useStore.getState()
  const now = readHistoryPlace(useStore.getState())
  if (now.view !== 'editor' || kind !== 'changed') return null
  const { id } =
    glyphs.length === 1
      ? glyphs[0]!
      : (glyphs.find((glyph) => glyph.id === place?.glyphId) ?? {})
  return (id !== now.glyphId && fontData?.glyphs[id ?? '']) || null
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

const hasGlyphs = (ids: string[]) => {
  const { fontData } = useStore.getState()
  return ids.every((id) => fontData?.glyphs[id])
}

const offerWayBack = () => {
  const {
    fontData,
    editorText,
    editorGlyphIds,
    editorTextCursorIndex,
    editorActiveGlyphIndex,
    activeMasterId,
    selectedLayerId,
    editLocation,
  } = useStore.getState()
  const from = fontData?.glyphs[editorGlyphIds[editorActiveGlyphIndex] ?? '']
  if (!from) return undefined
  const action = {
    label: i18n.t('history.back', { name: nameOf(from) }),
    onClick: () => {
      dropWayBack()
      const state = useStore.getState()
      if (!hasGlyphs(editorGlyphIds)) return
      const isInLine = editorGlyphIds.join() === state.editorGlyphIds.join()
      // Its axes may have other names since.
      const isMasterKept =
        state.fontData?.axes === fontData?.axes &&
        (!activeMasterId || state.fontData?.sources?.[activeMasterId])
      if (isMasterKept) {
        useStore.setState({ activeMasterId, selectedLayerId, editLocation })
      }
      state.setEditorTextState(
        editorText,
        editorGlyphIds,
        editorTextCursorIndex,
        editorActiveGlyphIndex
      )
      view.onOpenGlyph(isInLine)
    },
  }
  return { glyphIds: editorGlyphIds, from: keyOfView(), action }
}

const readWayBack = () =>
  wayBack?.place === keyOfPlace() && hasGlyphs(wayBack.glyphIds)
    ? wayBack
    : undefined

// Going on can lead to where it began, which is no way back then.
const findBackAction = () => {
  const found = readWayBack()
  return found?.from === keyOfView() ? undefined : found?.action
}

const announce = (step: Direction, next: NextStep) => {
  const glyph = findGlyphToOpen(next)
  if (glyph) {
    // Through several glyphs it still leads to where the first press was made.
    const from = readWayBack() ?? offerWayBack()
    openGlyph(glyph)
    useStore.setState((state) => showStepLayer(state, next.entry))
    wayBack = from ? { ...from, place: keyOfPlace() } : null
  }
  announced = { entry: next.entry, place: keyOfPlace(), at: Date.now() }
  say({
    title: i18n.t(`history.${step}.${next.kind}`, { what: nameStep(next) }),
    description: i18n.t(`history.${step}.${glyph ? 'opened' : 'again'}`),
    action: findBackAction(),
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

const takeStep = (step: Direction, next: NextStep, wasAnnounced = false) => {
  const { workspaceView } = useStore.getState()
  // Guides made here are seen to change as well.
  const isSeen =
    isOnCanvas(next) ||
    (next.project && workspaceView === 'editor' && !wasAnnounced)
  const glyphIdsOf = () =>
    Object.keys(useStore.getState().fontData?.glyphs ?? {}).join('\0')
  const before = glyphIdsOf()
  announced = null
  isStepping = true
  try {
    useStore.temporal.getState()[step]()
  } finally {
    isStepping = false
  }
  dropVanishedSelection()
  if (workspaceView === 'overview' || glyphIdsOf() !== before) {
    useStore.getState().refreshFilteredGlyphList()
  }
  const action = findBackAction()
  if (!isSeen || action) {
    say({
      title: i18n.t(`history.${step}.done`, { what: nameStep(next) }),
      action,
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
  // The note of the last one can still be read.
  if (!next) return
  if (announced?.entry === next.entry && announced.place === keyOfPlace()) {
    if (isKeyHeld || Date.now() - announced.at < READ_MS) return
    takeStep(step, next, true)
  } else if (!isExpected(next)) {
    announce(step, next)
  } else {
    takeStep(step, next)
  }
}
