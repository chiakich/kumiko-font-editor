import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphData } from '@/domain'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { useStore } from '@/store'

const layer = (id: string, rest = {}) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
  ...rest,
})
const glyph = (id: string): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'light',
  layerOrder: ['light', 'bold', 'backup'],
  unicodes: [],
  layers: {
    light: layer('light'),
    bold: layer('bold'),
    backup: layer('backup', { type: 'backup', associatedMasterId: 'bold' }),
  },
})
const axis = {
  name: 'Weight',
  tag: 'wght',
  label: 'Weight',
  minValue: 0,
  defaultValue: 0,
  maxValue: 100,
}
const FONT = (): FontData => ({
  glyphOrder: ['A', 'B'],
  glyphs: { A: glyph('A'), B: glyph('B') },
  axes: { axes: [axis], mappings: [] },
  sources: {
    light: { id: 'light', name: 'Light', location: { Weight: 0 } },
    bold: { id: 'bold', name: 'Bold', location: { Weight: 100 } },
  },
})
const store = () => useStore.getState()
const history = () => useStore.temporal.getState()
const steps = () => history().pastStates.length
const fontGuides = (id: string) => store().fontData!.sources![id].guidelines
const glyphGuides = (id = 'A', layerId = 'light') =>
  store().fontData!.glyphs[id].layers![layerId].guidelines
const shownGuides = (glyphId: string, showGuidelines = true) => {
  const { fontData, activeMasterId, editLocation, selectedLayerId } = store()
  return buildPositionedGlyphs({
    activeMasterId,
    activeToolId: 'pointer',
    editLocation,
    editorActiveGlyphIndex: 0,
    editorGlyphIds: [glyphId],
    fontData,
    selectedLayerId,
    layerGeometryCache: new Map(),
    showGuidelines,
  })[0].glyph.guidelines!.map(({ scope, y }) => [scope, y])
}
const PLACE = { x: 500, y: 380, angle: 0 }

const load = (fontData: FontData) => {
  store().loadProjectState('p', 'P', fontData)
  store().setSelectedGlyphId('A')
  store().setActiveMasterId(fontData.sources ? 'light' : null)
  store().markDraftSaved()
  history().clear()
}
beforeEach(() => load(FONT()))
afterEach(() => store().closeProjectState())

it('makes each change of a glyph guide one undo step', () => {
  store().addGuideline('A', 'glyph', PLACE)
  const { id } = glyphGuides()[0]
  store().updateGuideline('A', { scope: 'glyph', id }, { y: 400 })
  store().updateGuideline('A', { scope: 'glyph', id }, { y: 400 })
  expect(steps()).toBe(2)
  expect(store().dirtyGlyphIds).toEqual(['A'])
  store().deleteGuideline('A', { scope: 'glyph', id })
  expect(glyphGuides()).toEqual([])
  history().undo()
  history().undo()
  expect(glyphGuides()).toMatchObject([{ id, y: 380 }])
  history().undo()
  expect(glyphGuides()).toEqual([])
})

it('gives font guides to the shown master and marks the project', () => {
  store().addGuideline('A', 'font', PLACE)
  expect(fontGuides('light')).toMatchObject([PLACE])
  expect(fontGuides('bold')).toBeUndefined()
  expect(store().dirtyGlyphIds).toEqual([])
  expect(store().hasLocalChanges).toBe(true)
  expect(store().persistenceQueue.projectQueued).toBe(true)
  expect(shownGuides('A')).toEqual([['font', 380]])
  expect(shownGuides('B')).toEqual([['font', 380]])
  expect(shownGuides('A', false)).toEqual([])

  store().markDraftSaved()
  history().undo()
  expect(fontGuides('light') ?? []).toEqual([])
  expect(store().persistenceQueue.projectQueued).toBe(true)
})

it('uses the guides of its master in a backup', () => {
  store().setActiveMasterId('bold')
  store().addGuideline('A', 'font', { ...PLACE, y: 390 })
  store().setSelectedLayerId('backup')
  expect(shownGuides('A')).toEqual([['font', 390]])
  store().addGuideline('A', 'glyph', PLACE)
  expect(glyphGuides('A', 'backup')).toHaveLength(1)
  expect(glyphGuides('A', 'bold')).toEqual([])
})

it('moves a guide between the glyph and the font in one step', () => {
  store().addGuideline('A', 'glyph', PLACE)
  const [{ id }] = glyphGuides()
  store().updateGuideline('A', { scope: 'glyph', id }, { name: 'waist' })
  const before = steps()
  store().toggleGuidelineScope('A', { scope: 'glyph', id })
  expect(steps()).toBe(before + 1)
  expect(glyphGuides()).toEqual([])
  expect(fontGuides('light')).toMatchObject([{ ...PLACE, name: 'waist' }])
  expect(store().selectedGuideline).toEqual({
    glyphId: 'A',
    scope: 'font',
    id: fontGuides('light')![0].id,
  })
  history().undo()
  expect(glyphGuides()).toHaveLength(1)
  expect(fontGuides('light') ?? []).toEqual([])
})

it('names the only master of a font that has none yet', () => {
  const { glyphs, glyphOrder } = FONT()
  load({ glyphs, glyphOrder })
  store().addGuideline('A', 'font', PLACE)
  expect(fontGuides('light')).toMatchObject([PLACE])
  expect(steps()).toBe(1)
})

it('deletes the selected guide unless it is locked or of another glyph', () => {
  expect(store().deleteSelectedGuideline('A')).toBe(false)
  store().addGuideline('A', 'glyph', PLACE)
  const ref = { scope: 'glyph' as const, id: glyphGuides()[0].id }
  store().updateGuideline('A', ref, { locked: true })
  expect(store().deleteSelectedGuideline('A')).toBe(false)
  store().updateGuideline('A', ref, { locked: false })
  expect(store().deleteSelectedGuideline('B')).toBe(false)
  expect(store().deleteSelectedGuideline('A')).toBe(true)
  expect(glyphGuides()).toEqual([])
})

it('takes the selection from nodes but leaves them when it ends', () => {
  store().addGuideline('A', 'glyph', PLACE)
  const guide = store().selectedGuideline!
  store().setSelectedNodeIds(['p:n'])
  store().selectGuideline(null)
  expect(store().selectedNodeIds).toEqual(['p:n'])
  store().selectGuideline(guide)
  expect(store().selectedNodeIds).toEqual([])
})

it('shows the master whose shared guide is undone', () => {
  load(FONT())
  store().addGuideline('A', 'font', PLACE)
  store().setActiveMasterId('bold')

  history().undo()
  expect(fontGuides('light') ?? []).toHaveLength(0)
  expect(store().activeMasterId).toBe('light')
})
