import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { makePath, on } from '@/lib/curves/testOutlines'
import { useStore } from '@/store'

const makeLayer = (id: string): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [makePath([on(0, 0), on(300, 0), on(300, 200), on(0, 200)])],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 400, lsb: 0, rsb: 100 },
})
const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'light',
  layerOrder: ['light', 'bold'],
  layers: { light: makeLayer('light'), bold: makeLayer('bold') },
})

const store = () => useStore.getState()
const undoSteps = () => useStore.temporal.getState().pastStates.length
const pathsOf = (glyphId: string, layerId: string) =>
  store().fontData!.glyphs[glyphId]!.layers![layerId]!.paths
const next = () => [makePath([on(10, 0), on(350, 0), on(200, 200)])]
const editOf = (glyphId: string) => ({
  glyphId,
  layers: {
    light: { from: pathsOf(glyphId, 'light'), to: next() },
    bold: { from: pathsOf(glyphId, 'bold'), to: next() },
  },
})

beforeEach(() => {
  store().loadProjectState('project-a', 'Project A', {
    glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
  })
  useStore.temporal.getState().clear()
})
afterEach(() => {
  store().closeProjectState()
})

it('changes glyphs and masters in one step', () => {
  const before = store().fontData!
  const edits = [editOf('A'), editOf('B')]
  expect(store().applyOutlineEdits(edits)).toEqual(['A', 'B'])
  expect(pathsOf('B', 'bold')).toEqual(edits[1]!.layers.bold.to)
  expect(store().fontData!.glyphs.A!.layers!.light!.metrics).toMatchObject({
    lsb: 10,
    rsb: 50,
  })
  expect([...store().dirtyGlyphIds].sort()).toEqual(['A', 'B'])
  expect(undoSteps()).toBe(1)
  useStore.temporal.getState().undo()
  expect(store().fontData!.glyphs).toEqual(before.glyphs)
})

it('leaves a glyph alone if one of its masters changed meanwhile', () => {
  const edits = [editOf('A'), editOf('B')]
  store().applyOutlineEdits([
    {
      glyphId: 'A',
      layers: { bold: { from: pathsOf('A', 'bold'), to: next() } },
    },
  ])
  const [light, bold] = [pathsOf('A', 'light'), pathsOf('A', 'bold')]
  expect(store().applyOutlineEdits(edits)).toEqual(['B'])
  expect(pathsOf('A', 'light')).toBe(light)
  expect(pathsOf('A', 'bold')).toBe(bold)
})

it('leaves no trace without a change', () => {
  store().setSelectedNodeIds(['x:y'])
  const { fontData } = store()
  expect(store().applyOutlineEdits([])).toEqual([])
  expect(store().fontData).toBe(fontData)
  expect(store().selectedNodeIds).toEqual(['x:y'])
  expect(undoSteps()).toBe(0)
})
