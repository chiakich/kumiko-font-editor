import { afterEach, describe, expect, it } from 'vitest'
import { useStore } from '@/store'
import {
  getGlyphLayer,
  getLayerMetrics,
  type FontData,
  type GlyphData,
} from '@/domain'

const makeGlyph = (id: string, unicode: string | null = null): GlyphData =>
  ({
    id,
    name: id,
    unicodes: unicode ? [unicode] : [],
    metrics: { width: 1000, lsb: 0, rsb: 0 },
    paths: [],
    components: [],
    componentRefs: [],
  }) as unknown as GlyphData

const makeMetadataGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  layerOrder: ['public.default'],
})

describe('glyph actions', () => {
  afterEach(() => {
    useStore.getState().closeProjectState()
  })

  it('adds new unencoded glyphs to glyphOrder', () => {
    const fontData: FontData = {
      glyphOrder: ['A'],
      glyphs: {
        A: makeGlyph('A', '0041'),
      },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)

    const addedGlyphIds = useStore.getState().addGlyphs([
      {
        id: '.notdef',
        name: '.notdef',
        unicode: null,
      },
    ])

    expect(addedGlyphIds).toEqual(['.notdef'])
    expect(useStore.getState().fontData?.glyphOrder).toEqual(['A', '.notdef'])
  })

  it('removes a deleted glyph from glyphOrder', () => {
    const fontData: FontData = {
      glyphOrder: ['A', 'B', 'C'],
      glyphs: {
        A: makeGlyph('A', '0041'),
        B: makeGlyph('B', '0042'),
        C: makeGlyph('C', '0043'),
      },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)

    useStore.getState().deleteGlyphs(['B'])

    expect(useStore.getState().fontData?.glyphOrder).toEqual(['A', 'C'])
    expect(useStore.getState().fontData?.glyphs.B).toBeUndefined()
  })

  it('hydrates external glyph deletions without marking local dirty state', () => {
    const fontData: FontData = {
      glyphOrder: ['A', 'B', 'C'],
      glyphs: {
        A: makeGlyph('A', '0041'),
        B: makeGlyph('B', '0042'),
        C: makeGlyph('C', '0043'),
      },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)
    useStore.getState().setEditorTextState('ABC', ['A', 'B', 'C'], 2, 1)
    useStore.getState().setSelectedGlyphId('B')
    useStore.getState().markDraftSaved()

    useStore.getState().hydrateExternalGlyphDeletions(['B'])

    const state = useStore.getState()
    expect(state.fontData?.glyphOrder).toEqual(['A', 'C'])
    expect(state.fontData?.glyphs.B).toBeUndefined()
    expect(state.editorGlyphIds).toEqual(['A', 'C'])
    expect(state.selectedGlyphId).not.toBe('B')
    expect(state.dirtyGlyphIds).toEqual([])
    expect(state.deletedGlyphIds).toEqual([])
    expect(state.isDirty).toBe(false)
  })

  it('moves a deleted glyph from dirty to deleted tracking', () => {
    const fontData: FontData = {
      glyphOrder: ['A'],
      glyphs: { A: makeGlyph('A', '0041') },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)
    useStore.setState({ dirtyGlyphIds: ['A'], localDirtyGlyphIds: ['A'] })

    useStore.getState().deleteGlyphs(['A'])

    expect(useStore.getState().dirtyGlyphIds).not.toContain('A')
    expect(useStore.getState().deletedGlyphIds).toContain('A')
  })

  it('re-adding a deleted glyph clears it from deleted tracking', () => {
    const fontData: FontData = {
      glyphOrder: ['A'],
      glyphs: { A: makeGlyph('A', '0041') },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)
    useStore.getState().deleteGlyphs(['A'])

    useStore.getState().addGlyphs([{ id: 'A', name: 'A', unicode: '0041' }])

    expect(useStore.getState().deletedGlyphIds).not.toContain('A')
    expect(useStore.getState().dirtyGlyphIds).toContain('A')
  })

  it('renames a glyph and rewrites dependent references', () => {
    const fontData: FontData = {
      glyphOrder: ['A', 'B', 'C'],
      glyphs: {
        A: makeGlyph('A', '0041'),
        B: {
          ...makeGlyph('B', '0042'),
          leftMetricsKey: 'A',
          layers: {
            'public.default': {
              id: 'public.default',
              name: 'public.default',
              type: 'master',
              associatedMasterId: 'public.default',
              paths: [],
              componentRefs: [
                {
                  id: 'component-1',
                  glyphId: 'A',
                  x: 0,
                  y: 0,
                  scaleX: 1,
                  scaleY: 1,
                  rotation: 0,
                },
              ],
              anchors: [],
              guidelines: [],
              metrics: { width: 1000, lsb: 0, rsb: 0 },
            },
          },
        },
        C: makeGlyph('C', '0043'),
      },
      kerningGroups: [{ id: 'left-A', side: 'left', name: 'A', glyphs: ['A'] }],
      kerningPairs: [
        {
          left: { kind: 'glyph', glyph: 'A' },
          right: { kind: 'glyph', glyph: 'B' },
          value: -50,
        },
      ],
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)

    const renamed = useStore.getState().renameGlyph('A', 'A.alt')
    const state = useStore.getState()

    expect(renamed).toBe(true)
    expect(state.fontData?.glyphs.A).toBeUndefined()
    expect(state.fontData?.glyphs['A.alt']?.id).toBe('A.alt')
    expect(state.fontData?.glyphOrder).toEqual(['A.alt', 'B', 'C'])
    expect(
      state.fontData?.glyphs.B.layers?.['public.default'].componentRefs[0]
        .glyphId
    ).toBe('A.alt')
    expect(state.fontData?.glyphs.B.leftMetricsKey).toBe('A.alt')
    expect(state.fontData?.kerningGroups?.[0].glyphs).toEqual(['A.alt'])
    expect(state.fontData?.kerningPairs?.[0].left).toEqual({
      kind: 'glyph',
      glyph: 'A.alt',
    })
    expect(state.deletedGlyphIds).toContain('A')
    expect(state.dirtyGlyphIds).toEqual(['A.alt', 'B'])
  })

  it('renames a glyph that refers to itself, and undoes it', () => {
    const refersToA = { id: 'ref', glyphId: 'A', x: 0, y: 0 }
    const makeReferringGlyph = (id: string) =>
      ({
        ...makeMetadataGlyph(id),
        leftMetricsKey: 'A',
        layers: {
          'public.default': {
            id: 'public.default',
            name: 'public.default',
            type: 'master',
            paths: [],
            componentRefs: id === 'A' ? [] : [refersToA],
            anchors: [],
            guidelines: [],
            metrics: { width: 1000, lsb: 0, rsb: 0 },
            background: { paths: [], componentRefs: [refersToA] },
          },
        },
      }) as unknown as GlyphData
    useStore.getState().loadProjectState('project-a', 'Project A', {
      glyphOrder: ['A', 'B'],
      glyphs: { A: makeReferringGlyph('A'), B: makeReferringGlyph('B') },
      verticalKerningPairsByMaster: {
        bold: [
          {
            left: { kind: 'glyph', glyph: 'A' },
            right: { kind: 'glyph', glyph: 'A' },
            value: 5,
          },
        ],
      },
    })
    const before = useStore.getState().fontData!

    expect(useStore.getState().renameGlyph('A', 'C')).toBe(true)
    const { fontData, dirtyGlyphIds } = useStore.getState()
    expect(Object.keys(fontData!.glyphs).sort()).toEqual(['B', 'C'])
    expect(JSON.stringify(fontData)).not.toContain('"A"')
    expect(dirtyGlyphIds).toEqual(['C', 'B'])

    useStore.temporal.getState().undo()
    expect(useStore.getState().fontData!.glyphs).toEqual(before.glyphs)
  })

  it('refuses to rename onto an existing glyph', () => {
    const fontData: FontData = {
      glyphOrder: ['A', 'B'],
      glyphs: {
        A: makeGlyph('A', '0041'),
        B: makeGlyph('B', '0042'),
      },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)

    expect(useStore.getState().renameGlyph('A', 'B')).toBe(false)
    expect(useStore.getState().fontData?.glyphOrder).toEqual(['A', 'B'])
    expect(useStore.getState().deletedGlyphIds).toEqual([])
    expect(useStore.getState().dirtyGlyphIds).toEqual([])
  })

  it('moves a drawn shape to the side bearings that are typed in', () => {
    const { loadProjectState, createPath, updateGlyphMetrics } =
      useStore.getState()
    loadProjectState('project-a', 'Project A', {
      glyphOrder: ['A'],
      glyphs: { A: { ...makeGlyph('A', '0041') } },
    })
    createPath('A', {
      closed: true,
      nodes: [200, 600, 400].map((x, index) => ({
        id: `n${index}`,
        x,
        y: index * 100,
        kind: 'oncurve',
        segmentType: 'line',
      })),
    })
    const read = () => {
      const layer = getGlyphLayer(useStore.getState().fontData?.glyphs.A, null)!
      return {
        xs: layer.paths[0].nodes.map(({ x }) => x),
        ...getLayerMetrics(layer),
      }
    }
    const { width } = read()
    expect(read()).toMatchObject({ lsb: 200, rsb: width - 600 })
    updateGlyphMetrics('A', { lsb: 50 })
    expect(read()).toEqual({
      xs: [50, 450, 250],
      lsb: 50,
      width: width - 150,
      rsb: width - 600,
    })
    updateGlyphMetrics('A', { rsb: 80 })
    expect(read()).toMatchObject({ lsb: 50, width: 530, rsb: 80 })
    updateGlyphMetrics('A', { width: 1000 })
    expect(read()).toMatchObject({ lsb: 50, width: 1000, rsb: 550 })
  })

  it('keeps the width of a glyph made of components when its side bearing changes', () => {
    const { loadProjectState, updateGlyphMetrics } = useStore.getState()
    const glyph = {
      ...makeGlyph('A', '0041'),
      metrics: { width: 600, lsb: 40, rsb: 60 },
      componentRefs: [
        {
          id: 'c',
          glyphId: 'B',
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        },
      ],
    }
    loadProjectState('project-a', 'Project A', {
      glyphOrder: ['A', 'B'],
      glyphs: { A: glyph, B: makeGlyph('B', '0042') },
    })
    updateGlyphMetrics('A', { rsb: 90 })
    expect(
      getGlyphLayer(useStore.getState().fontData?.glyphs.A, null)!.metrics
    ).toEqual({ width: 630, lsb: 40, rsb: 90 })
  })

  it('counts components and keystrokes when a side bearing is typed', () => {
    const { createPath, loadProjectState, updateGlyphMetrics } =
      useStore.getState()
    const component = {
      id: 'c',
      glyphId: 'B',
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    }
    loadProjectState('project-a', 'Project A', {
      glyphOrder: ['space', 'A', 'B'],
      glyphs: {
        space: {
          ...makeGlyph('space', '0020'),
          metrics: { width: 1000, lsb: 0, rsb: 1000 },
        },
        A: { ...makeGlyph('A', '0041'), componentRefs: [component] },
        B: makeGlyph('B', '0042'),
      },
    })
    const read = (id: string) =>
      getGlyphLayer(useStore.getState().fontData?.glyphs[id], null)!

    updateGlyphMetrics('space', { lsb: 5 })
    updateGlyphMetrics('space', { lsb: 50 })
    expect(getLayerMetrics(read('space'))).toMatchObject({
      width: 1050,
      lsb: 50,
    })

    createPath('A', {
      closed: true,
      nodes: [400, 900].map((x, index) => ({
        id: `n${index}`,
        x,
        y: 0,
        kind: 'oncurve',
        segmentType: 'line',
      })),
    })
    useStore.setState((state) => {
      getGlyphLayer(state.fontData!.glyphs.A, null)!.metrics = {
        width: 1000,
        lsb: 50,
        rsb: 100,
      }
    })
    expect(getLayerMetrics(read('A')).lsb).toBe(50)
    updateGlyphMetrics('A', { lsb: 60 })
    expect(read('A').metrics).toEqual({ width: 1010, lsb: 60, rsb: 100 })
    expect(read('A').componentRefs[0].x).toBe(10)
    expect(read('A').paths[0].nodes.map(({ x }) => x)).toEqual([410, 910])
  })

  it('does not synthesize empty layers for metadata-only glyph geometry edits', () => {
    const fontData: FontData = {
      glyphOrder: ['A', 'B'],
      glyphs: {
        A: makeMetadataGlyph('A'),
        B: makeGlyph('B', '0042'),
      },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)

    expect(useStore.getState().fontData?.glyphs.A.layers).toBeUndefined()

    useStore.getState().updateGlyphMetrics('A', { width: 700 })
    useStore.getState().updateNodePosition('A', 'path-1', 'node-1', {
      x: 10,
      y: 20,
    })
    expect(useStore.getState().addComponentRef('A', 'B')).toBe(false)
    useStore.getState().createBackupLayer('A')
    useStore.getState().createPath('A', {
      closed: false,
      nodes: [],
    })

    expect(useStore.getState().fontData?.glyphs.A.layers).toBeUndefined()
    expect(useStore.getState().dirtyGlyphIds).toEqual([])
    expect(useStore.getState().persistenceQueue.glyphIds).toEqual([])
  })

  it('uses unitsPerEm for new glyph width when existing glyphs are metadata-only', () => {
    const fontData: FontData = {
      glyphOrder: ['A'],
      unitsPerEm: 2048,
      glyphs: {
        A: makeMetadataGlyph('A'),
      },
    }
    useStore.getState().loadProjectState('project-a', 'Project A', fontData)

    expect(
      useStore.getState().addGlyphs([
        {
          id: 'B',
          name: 'B',
          unicode: '0042',
        },
      ])
    ).toEqual(['B'])

    expect(
      useStore.getState().fontData?.glyphs.B.layers?.['public.default']?.metrics
        .width
    ).toBe(2048)
  })
})
