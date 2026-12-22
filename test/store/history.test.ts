import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FontData, GlyphData } from '@/domain'
import { useStore } from '@/store'

const makeGlyph = (id: string, width = 1000): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'm',
  layerOrder: ['m'],
  unicodes: [],
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width, lsb: 0, rsb: 0 },
    },
  },
})
const shellOf = (glyph: GlyphData): GlyphData => {
  const shell = { ...glyph, activeLayerId: null }
  delete shell.layers
  return shell
}
const store = () => useStore.getState()
const history = () => useStore.temporal.getState()
const widthOf = (id: string) =>
  store().fontData!.glyphs[id]?.layers?.m?.metrics.width
const save = () => store().markDraftSaved()

beforeEach(() => {
  const fontData: FontData = {
    glyphOrder: ['A', 'B', 'C'],
    glyphs: {
      A: makeGlyph('A'),
      B: makeGlyph('B'),
      C: shellOf(makeGlyph('C')),
    },
  }
  store().loadProjectState('project-a', 'Project A', fontData)
  store().setSelectedGlyphId('A')
  history().clear()
})
afterEach(() => store().closeProjectState())

describe('undo and redo', () => {
  it('queue the restored glyph for saving', () => {
    store().updateGlyphMetrics('A', { width: 900 })
    save()
    expect(store().dirtyGlyphIds).toEqual([])

    history().undo()
    expect(widthOf('A')).toBe(1000)
    expect(store().dirtyGlyphIds).toEqual(['A'])
    expect(store().isDirty).toBe(true)

    save()
    history().redo()
    expect(widthOf('A')).toBe(900)
    expect(store().dirtyGlyphIds).toEqual(['A'])
  })

  it('keep the outlines of a changed glyph that was not being edited', () => {
    store().updateGlyphMetrics('B', { width: 900 })
    save()
    history().undo()
    expect(widthOf('B')).toBe(1000)
    useStore.setState({ localDirtyGlyphIds: [] })
    history().redo()
    expect(widthOf('B')).toBe(900)
    history().undo()
    expect(widthOf('B')).toBe(1000)
  })

  it('walk back through several glyphs', () => {
    store().updateGlyphMetrics('A', { width: 900 })
    store().updateGlyphMetrics('B', { width: 800 })
    save()
    history().undo()
    history().undo()
    expect([widthOf('A'), widthOf('B')]).toEqual([1000, 1000])
    expect([...store().dirtyGlyphIds].sort()).toEqual(['A', 'B'])
    history().redo()
    history().redo()
    expect([widthOf('A'), widthOf('B')]).toEqual([900, 800])
    expect(history().futureStates).toHaveLength(0)
  })

  it('leave glyphs alone that the step did not change', () => {
    store().updateGlyphMetrics('A', { width: 900 })
    save()
    store().hydrateGlyphGeometry([makeGlyph('B', 700), makeGlyph('C', 600)])
    history().undo()
    expect([widthOf('A'), widthOf('B'), widthOf('C')]).toEqual([1000, 700, 600])
    expect(store().dirtyGlyphIds).toEqual(['A'])
  })

  it('bring back deleted glyphs in one step', () => {
    store().deleteGlyphs(['A', 'B'])
    save()
    expect(store().fontData!.glyphOrder).toEqual(['C'])
    history().undo()
    expect(store().fontData!.glyphOrder).toEqual(['A', 'B', 'C'])
    expect([widthOf('A'), widthOf('B')]).toEqual([1000, 1000])
    expect(store().dirtyGlyphIds).toEqual(['A', 'B'])
    expect(store().localDeletedGlyphIds).toEqual([])
    expect(store().persistenceQueue.projectQueued).toBe(true)

    save()
    history().redo()
    expect(store().fontData!.glyphs.A).toBeUndefined()
    expect(store().deletedGlyphIds).toEqual(['A', 'B'])
  })
})
