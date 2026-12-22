import 'fake-indexeddb/auto'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GlyphData } from '@/domain'
import { deleteGlyphsWithUndo } from '@/features/common/glyphInspector/utils/deleteGlyphs'
import { saveDraftSnapshot } from '@/lib/project/draftSave'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometryClosure,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { useStore } from '@/store'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

const LAYER = 'public.default'
const makeGlyph = (id: string, width: number): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  activeLayerId: LAYER,
  layerOrder: [LAYER],
  layers: {
    [LAYER]: {
      id: LAYER,
      name: LAYER,
      type: 'master',
      associatedMasterId: LAYER,
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width, lsb: 0, rsb: 0 },
    },
  },
})

const save = async () => {
  const state = useStore.getState()
  await saveDraftSnapshot({
    projectId: state.projectId!,
    projectTitle: state.projectTitle,
    fontData: state.fontData!,
    dirtyGlyphIds: state.dirtyGlyphIds,
    deletedGlyphIds: state.deletedGlyphIds,
    projectQueued: state.persistenceQueue.projectQueued,
    glyphEditTimes: state.glyphEditTimes,
    selectedLayerId: state.selectedLayerId,
  })
  state.markDraftSaved()
}
const savedWidths = async (ids: string[]) =>
  (await loadProjectGlyphGeometryClosure('p', ids)).map(
    (glyph) => glyph.layers![LAYER]!.metrics.width
  )

afterEach(() => store().closeProjectState())

const store = () => useStore.getState()
const history = () => useStore.temporal.getState()
// What a commit and a long scroll through the overview leave behind.
const commitAndEvict = () => {
  history().pause()
  useStore.setState((state) => {
    state.localDirtyGlyphIds = []
    for (const glyph of Object.values(state.fontData!.glyphs)) {
      delete glyph.layers
      glyph.activeLayerId = null
    }
  })
  history().resume()
}

beforeEach(async () => {
  await saveProjectDraft({
    id: 'p',
    title: 'P',
    lastModified: 1,
    fontData: {
      glyphOrder: ['A', 'B', 'C'],
      glyphs: {
        A: makeGlyph('A', 500),
        B: makeGlyph('B', 600),
        C: makeGlyph('C', 700),
      },
    },
  })
  const draft = await loadProjectDraftMetadata('p')
  useStore.getState().loadProjectState('p', 'P', draft!.fontData!)
  useStore.temporal.getState().clear()
})
it('undoes a saved deletion of glyphs that were never opened', async () => {
  await deleteGlyphsWithUndo(['A', 'B'])
  await save()
  expect(await savedWidths(['A', 'B', 'C'])).toEqual([700])

  useStore.temporal.getState().undo()
  await save()
  expect(await savedWidths(['A', 'B', 'C'])).toEqual([500, 600, 700])
  const reloaded = await loadProjectDraftMetadata('p')
  expect(reloaded!.fontData!.glyphOrder).toEqual(['A', 'B', 'C'])
})

it('redoes a committed edit whose outlines were evicted', async () => {
  store().hydrateGlyphGeometry([makeGlyph('A', 500)])
  store().updateGlyphMetrics('A', { width: 900 })
  await save()
  commitAndEvict()

  history().undo()
  await save()
  expect(await savedWidths(['A'])).toEqual([500])
  commitAndEvict()
  history().redo()
  await save()
  expect(await savedWidths(['A'])).toEqual([900])
})

it('redoes a committed paste whose outlines were evicted', async () => {
  const [pastedId] = store().pasteGlyphCopies([makeGlyph('N', 800)])
  await save()
  commitAndEvict()

  history().undo()
  await save()
  expect(await savedWidths([pastedId!])).toEqual([])
  history().redo()
  await save()
  expect(await savedWidths([pastedId!])).toEqual([800])
})
