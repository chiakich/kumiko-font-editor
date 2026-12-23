import { afterEach, describe, expect, it } from 'vitest'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { useStore } from '@/store'
import { getGlyphMapIndex } from '@/store/glyphMapIndex'
import type { FontData, GlyphData } from '@/domain'

const makeGlyph = (id: string): GlyphData =>
  ({
    id,
    name: id,
    unicodes: [],
    activeLayerId: 'public.default',
    layerOrder: ['public.default'],
    layers: {
      'public.default': {
        id: 'public.default',
        name: 'public.default',
        paths: [
          {
            id: `${id}-path`,
            closed: false,
            nodes: [
              {
                id: `${id}-node`,
                kind: 'oncurve',
                segmentType: 'line',
                x: 0,
                y: 0,
              },
            ],
          },
        ],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 0 },
      },
    },
  }) as unknown as GlyphData

const makeMetadataGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  layerOrder: ['public.default'],
})

const loadFont = () => {
  const fontData: FontData = {
    glyphOrder: ['A', 'B', 'C', 'D'],
    glyphs: {
      A: makeGlyph('A'),
      B: makeGlyph('B'),
      C: makeGlyph('C'),
      D: makeMetadataGlyph('D'),
    },
  }
  useStore.getState().loadProjectState('project-a', 'Project A', fontData, null)
}

describe('glyph geometry eviction', () => {
  afterEach(() => {
    useStore.getState().closeProjectState()
  })

  it('evicts least recently used geometry while keeping the selected glyph and new batch', () => {
    loadFont()

    useStore.getState().hydrateGlyphGeometry([makeGlyph('D')], {
      maxLoadedGlyphs: 2,
    })

    const glyphs = useStore.getState().fontData?.glyphs
    expect(glyphs?.A && isGlyphGeometryLoaded(glyphs.A)).toBe(true)
    expect(glyphs?.B && isGlyphGeometryLoaded(glyphs.B)).toBe(false)
    expect(glyphs?.C && isGlyphGeometryLoaded(glyphs.C)).toBe(false)
    expect(glyphs?.D && isGlyphGeometryLoaded(glyphs.D)).toBe(true)
    expect(glyphs?.B?.layerOrder).toEqual(['public.default'])
  })

  it('does not evict dirty glyph geometry even when protected glyphs exceed the limit', () => {
    loadFont()
    useStore.setState({
      dirtyGlyphIds: ['B'],
      localDirtyGlyphIds: ['B'],
    })

    useStore.getState().hydrateGlyphGeometry([makeGlyph('D')], {
      maxLoadedGlyphs: 2,
    })

    const glyphs = useStore.getState().fontData?.glyphs
    expect(glyphs?.A && isGlyphGeometryLoaded(glyphs.A)).toBe(true)
    expect(glyphs?.B && isGlyphGeometryLoaded(glyphs.B)).toBe(true)
    expect(glyphs?.C && isGlyphGeometryLoaded(glyphs.C)).toBe(false)
    expect(glyphs?.D && isGlyphGeometryLoaded(glyphs.D)).toBe(true)
  })

  it('knows which glyphs are loaded without scanning again', () => {
    loadFont()
    const glyphsInStore = () => useStore.getState().fontData!.glyphs
    const scan = () => {
      const glyphs = glyphsInStore()
      return {
        count: Object.keys(glyphs).length,
        loadedIds: new Set(
          Object.keys(glyphs).filter((id) => isGlyphGeometryLoaded(glyphs[id]))
        ),
      }
    }
    expect(getGlyphMapIndex(glyphsInStore())).toEqual(scan())

    const { A } = glyphsInStore()
    useStore.getState().hydrateGlyphGeometry([makeGlyph('A'), makeGlyph('D')], {
      geometryOnly: true,
      maxLoadedGlyphs: 2,
    })
    expect(getGlyphMapIndex(glyphsInStore())).toEqual(scan())
    expect([...scan().loadedIds]).toEqual(['A', 'D'])
    expect(glyphsInStore().A).toBe(A)

    useStore.getState().deleteGlyphs(['D'])
    expect(getGlyphMapIndex(glyphsInStore())).toEqual(scan())
  })

  it('never evicts glyphs that are still wanted', () => {
    loadFont()
    useStore.getState().hydrateGlyphGeometry([makeGlyph('D')], {
      geometryOnly: true,
      keepGlyphIds: ['B', 'C', 'D'],
      maxLoadedGlyphs: 2,
    })
    const { loadedIds } = getGlyphMapIndex(useStore.getState().fontData!.glyphs)
    expect(loadedIds).toEqual(new Set(['A', 'B', 'C', 'D']))
  })

  it('shows the selected layer of the selected glyph after any load', () => {
    loadFont()
    const bold = makeGlyph('A')
    bold.layers!.bold = {
      ...bold.layers!['public.default']!,
      id: 'bold',
      name: 'bold',
    }
    useStore.getState().hydrateGlyphGeometry([bold])
    useStore.setState({ selectedGlyphId: 'A', selectedLayerId: 'bold' })
    const activeLayerId = () =>
      useStore.getState().fontData!.glyphs.A!.activeLayerId
    expect(activeLayerId()).toBe('public.default')

    useStore
      .getState()
      .hydrateGlyphGeometry([makeGlyph('D')], { geometryOnly: true })
    expect(activeLayerId()).toBe('bold')
  })

  it('keeps the overview list as it is when only outlines are loaded', () => {
    loadFont()
    const before = useStore.getState().filteredGlyphList

    useStore
      .getState()
      .hydrateGlyphGeometry([makeGlyph('D')], { geometryOnly: true })
    expect(useStore.getState().filteredGlyphList).toBe(before)

    const renamed = { ...makeGlyph('D'), name: 'Delta' }
    useStore.getState().hydrateGlyphGeometry([renamed])
    expect(
      useStore.getState().filteredGlyphList.map((glyph) => glyph.name)
    ).toContain('Delta')
  })

  it('refreshes the overview list for a filter that reads outlines', () => {
    loadFont()
    useStore.setState({
      overviewCustomFilters: [
        {
          id: 'drawn',
          name: 'Drawn',
          mode: 'all',
          rules: [
            {
              id: 'group',
              type: 'group',
              mode: 'any',
              rules: [
                { id: 'r', field: 'pathCount', operator: 'is', value: '1' },
              ],
            },
          ],
        },
      ],
    })
    const before = useStore.getState().filteredGlyphList

    useStore
      .getState()
      .hydrateGlyphGeometry([makeGlyph('D')], { geometryOnly: true })
    const after = useStore.getState().filteredGlyphList
    expect(after).not.toBe(before)
    expect(isGlyphGeometryLoaded(after.find((glyph) => glyph.id === 'D'))).toBe(
      true
    )
    useStore.setState({ overviewCustomFilters: [] })
  })

  it('keeps unsaved edits when a lazy load brings the saved glyph', () => {
    loadFont()
    const color = { kind: 'glyphs', index: 1 } as never
    useStore.getState().setGlyphColor('D', color)
    useStore
      .getState()
      .hydrateGlyphGeometry([{ ...makeGlyph('D'), note: 'saved' }], {
        geometryOnly: true,
      })
    const loaded = useStore.getState().fontData!.glyphs.D!
    expect(isGlyphGeometryLoaded(loaded)).toBe(true)
    expect(loaded.color).toEqual(color)
    expect(loaded.note).toBe('saved')

    const edited = useStore.getState().fontData!.glyphs.A!.layers
    useStore
      .getState()
      .hydrateGlyphGeometry([makeGlyph('A')], { geometryOnly: true })
    expect(useStore.getState().fontData!.glyphs.A!.layers).toEqual(edited)
  })

  it('takes a layer that was added to the saved glyph', () => {
    loadFont()
    const saved = makeGlyph('D')
    const layers = saved.layers!
    layers.bold = { ...layers['public.default']!, id: 'bold', name: 'bold' }
    useStore
      .getState()
      .hydrateGlyphGeometry(
        [{ ...saved, layerOrder: ['public.default', 'bold'] }],
        { geometryOnly: true }
      )
    expect(useStore.getState().fontData!.glyphs.D!.layerOrder).toEqual([
      'public.default',
      'bold',
    ])
  })

  it('rebuilds the overview list when leaving the editor', () => {
    loadFont()
    useStore.getState().setWorkspaceView('editor')
    useStore.temporal.getState().clear()
    useStore.getState().deleteGlyphs(['B'])
    const listed = () =>
      useStore.getState().filteredGlyphList.map((glyph) => glyph.id)
    expect(listed()).not.toContain('B')
    useStore.temporal.getState().undo()
    useStore.getState().setWorkspaceView('overview')
    expect(listed()).toContain('B')
  })
})
