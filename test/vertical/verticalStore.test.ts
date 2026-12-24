import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FontData } from '@/domain'
import { centreCell, editCell, getCell } from '@/features/editor/vertical/cell'
import {
  openInColumn,
  switchWritingDirection,
} from '@/features/editor/vertical/writingDirection'
import {
  isSetInColumns,
  setSetInColumns,
} from '@/lib/preferences/writingDirection'
import { deleteKumikoProject } from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { makeFont, makeGlyph } from './verticalTestFont'

const store = () => useStore.getState()
const history = () => useStore.temporal.getState()
const metricsOf = (master: string) =>
  store().fontData!.glyphs.A.layers![master].verticalMetrics

const load = (fontData: FontData, projectId = 'p') => {
  store().loadProjectState(projectId, 'P', fontData)
  store().setSelectedGlyphId('A')
  history().clear()
}

beforeEach(() => {
  const glyph = makeGlyph('A', [100, 0, 900, 700], { masters: ['L', 'B'] })
  load(
    makeFont([
      glyph,
      makeGlyph('comma', [50, -100, 350, 200], { character: '、' }),
      makeGlyph('comma.vert', [600, 500, 950, 800]),
    ])
  )
})
afterEach(() => {
  setSetInColumns('p', false)
  store().closeProjectState()
})

it('changes one master in one step', () => {
  store().updateGlyphVerticalMetrics('A', { origin: 850.4, height: 1100 })
  expect(metricsOf('L')).toEqual({ origin: 850, height: 1100 })
  expect(metricsOf('B')).toBeUndefined()
  expect(store().dirtyGlyphIds).toEqual(['A'])
  expect(history().pastStates).toHaveLength(1)

  store().updateGlyphVerticalMetrics('A', { origin: 850 })
  expect(history().pastStates).toHaveLength(1)

  history().undo()
  expect(metricsOf('L')).toBeUndefined()
  history().redo()
  expect(metricsOf('L')).toEqual({ origin: 850, height: 1100 })
})

it('takes the vertical metrics along to a new master', () => {
  store().updateGlyphVerticalMetrics('A', { height: 1100 })
  const layers = store().fontData!.glyphs.A.layers!
  useStore.setState((state) => {
    delete state.fontData!.glyphs.A.layers!.B
    state.fontData!.sources = {
      L: { id: 'L', name: 'L', location: {} },
      B: { id: 'B', name: 'B', location: {} },
    }
  })
  store().createGlyphMasterLayer('A', 'B')
  expect(layers.L.verticalMetrics).toEqual({ height: 1100 })
  expect(metricsOf('B')).toEqual({ height: 1100 })
})

it('moves the cell for a side, and keeps its origin for a height', () => {
  const cell = { top: 880, height: 1000 }
  const bearings = { top: 180, bottom: 120 }
  expect(editCell(cell, bearings, 'top', 200)).toEqual({
    top: 900,
    height: 1000,
  })
  expect(editCell(cell, bearings, 'bottom', 200)).toEqual({
    top: 800,
    height: 1000,
  })
  expect(editCell(cell, bearings, 'height', 0)).toEqual({ top: 880, height: 1 })
  expect(centreCell(cell, bearings)).toEqual({ top: 850, height: 1000 })
  expect(editCell(cell, null, 'top', 5)).toBe(cell)
})

it('reads the cell from the layer, the file or the font', () => {
  const fontData = store().fontData!
  const cellOf = (options: Parameters<typeof makeGlyph>[2]) =>
    getCell(fontData, makeGlyph('g', null, options).layers!.m)
  expect(cellOf({})).toEqual({ top: 880, height: 1000 })
  expect(cellOf({ ufoOrigin: 700 })).toEqual({ top: 700, height: 1000 })
  expect(
    cellOf({ ufoOrigin: 700, vertical: { origin: 820, height: 900 } })
  ).toEqual({ top: 820, height: 900 })
})

it('remembers the direction of each project', () => {
  switchWritingDirection(true)
  expect(isSetInColumns('p')).toBe(true)
  expect(isSetInColumns('q')).toBe(false)
  switchWritingDirection(false)
  expect(isSetInColumns('p')).toBe(false)
})

it('opens the vertical form, and the typed one again when turned back', () => {
  switchWritingDirection(true)
  store().setEditorTextState('、、', ['comma', 'comma'], 2, 0)
  openInColumn(1, 'comma.vert')
  expect(store().editorGlyphIds).toEqual(['comma', 'comma.vert'])
  expect(store().editorActiveGlyphIndex).toBe(1)
  expect(store().editorText).toBe('、、')
  switchWritingDirection(false)
  expect(store().editorGlyphIds).toEqual(['comma', 'comma'])
  expect(store().editorActiveGlyphIndex).toBe(1)
})

it('keeps a line that was not typed', () => {
  store().setEditorTextState('、', ['comma', 'comma.vert'], 1, 1)
  switchWritingDirection(true)
  switchWritingDirection(false)
  expect(store().editorGlyphIds).toEqual(['comma', 'comma.vert'])
})

it('forgets the direction of a deleted project', async () => {
  setSetInColumns('gone', true)
  await deleteKumikoProject('other')
  expect(isSetInColumns('gone')).toBe(true)
  await deleteKumikoProject('gone')
  expect(isSetInColumns('gone')).toBe(false)
})
