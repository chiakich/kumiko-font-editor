import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  classifyRawFeatureTextSource,
  createEmptyOpenTypeFeaturesState,
  selectUfoFeatureText,
  setRawFeatureTextSource,
} from '@/lib/openTypeFeatures'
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
const evict = (id: string) => {
  history().pause()
  useStore.setState((state) => {
    state.localDirtyGlyphIds = []
    state.fontData!.glyphs[id] = shellOf(state.fontData!.glyphs[id]!)
  })
  history().resume()
}
const save = () => store().markDraftSaved()

beforeEach(() => {
  const fontData: FontData = {
    glyphOrder: ['A', 'B', 'C'],
    glyphs: {
      A: makeGlyph('A'),
      B: makeGlyph('B'),
      C: { ...shellOf(makeGlyph('C')), color: undefined },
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

  it('bring back what GDEF says about a deleted glyph', () => {
    const gdef = {
      glyphClasses: { base: ['A', 'B'] },
      ligatureCarets: [{ glyph: 'A', carets: [1] }],
    }
    store().updateFontSettings({
      openTypeFeatures: { ...createEmptyOpenTypeFeaturesState(), gdef },
    })
    const current = () => store().fontData!.openTypeFeatures!.gdef
    store().deleteGlyphs(['A'])
    expect(current()).toEqual({
      glyphClasses: { base: ['B'] },
      ligatureCarets: [],
    })
    history().undo()
    expect(current()).toEqual(gdef)
  })

  it('keep a hand-written feature file when a glyph it names is deleted', () => {
    const text = '# mine\nfeature liga { sub B C by B_C; } liga;\n'
    const section = '\ntable GDEF { GlyphClassDef [A B], , , ; } GDEF;\n'
    store().updateFontSettings({
      openTypeFeatures: classifyRawFeatureTextSource(
        setRawFeatureTextSource(
          createEmptyOpenTypeFeaturesState(),
          text + section,
          { origin: 'ufo-import', verbatimText: text + section }
        )
      ),
    })
    expect(store().fontData!.openTypeFeatures!.gdef).toBeTruthy()
    store().deleteGlyphs(['A'])
    expect(selectUfoFeatureText(store().fontData!)).toBe(text + section)
  })

  it('restore every version after the outlines were evicted', () => {
    store().updateGlyphMetrics('B', { width: 900 })
    save()
    evict('B')
    history().undo()
    expect(widthOf('B')).toBe(1000)
    history().redo()
    expect(widthOf('B')).toBe(900)
  })

  it('do not treat showing another layer as a change', () => {
    const glyph = makeGlyph('A')
    glyph.layers!.bold = { ...glyph.layers!.m!, id: 'bold', name: 'bold' }
    store().hydrateGlyphGeometry([glyph])
    useStore.setState({ selectedLayerId: 'bold' })
    store().setSelectedGlyphId('A')
    expect(store().fontData!.glyphs.A!.activeLayerId).toBe('bold')
    expect(history().pastStates).toHaveLength(0)
  })

  it('cannot go back past a reload of the project', () => {
    store().updateGlyphMetrics('A', { width: 900 })
    store().loadProjectState('project-a', 'Project A', {
      glyphs: { A: makeGlyph('A', 700) },
    })
    history().undo()
    expect(widthOf('A')).toBe(700)
    expect(store().dirtyGlyphIds).toEqual([])
  })

  it('keep an undone colour when the outlines load before it is saved', () => {
    store().setGlyphColor('C', [1, 0, 0, 1])
    save()
    history().undo()
    store().hydrateGlyphGeometry([{ ...makeGlyph('C'), color: [1, 0, 0, 1] }], {
      geometryOnly: true,
    })
    expect(store().fontData!.glyphs.C!.color).toBeUndefined()
  })

  it('stay fast when a large font is deleted and restored', () => {
    const ids = Array.from({ length: 15_000 }, (_, index) => `g${index}`)
    store().loadProjectState('project-a', 'Project A', {
      glyphOrder: ids,
      glyphs: Object.fromEntries(ids.map((id) => [id, makeGlyph(id)])),
    })
    const startedAt = performance.now()
    store().deleteGlyphs(ids.slice(1))
    history().undo()
    expect(performance.now() - startedAt).toBeLessThan(5_000)
    expect(store().dirtyGlyphIds).toHaveLength(ids.length - 1)
  })
})
