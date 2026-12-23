import { afterEach, describe, expect, it } from 'vitest'
import { useStore } from '@/store'
import type { FontData, GlyphData } from '@/domain'
import {
  buildPositionedGlyphs,
  type LayerGeometryCacheEntry,
} from '@/features/editor/canvas/workspace/layout/positionedGlyphs'

const twoMasterGlyph = (): GlyphData => ({
  id: 'A',
  name: 'A',
  activeLayerId: 'Light',
  layerOrder: ['Light', 'Bold'],
  layers: {
    Light: {
      id: 'Light',
      name: 'Light',
      type: 'master',
      associatedMasterId: 'Light',
      paths: [
        {
          id: 'p',
          closed: true,
          nodes: [
            { id: 'n', x: 10, y: 0, kind: 'oncurve', segmentType: 'line' },
          ],
        },
      ],
      components: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { lsb: 0, rsb: 0, width: 500 },
    },
    Bold: {
      id: 'Bold',
      name: 'Bold',
      type: 'master',
      associatedMasterId: 'Bold',
      paths: [
        {
          id: 'p',
          closed: true,
          nodes: [
            { id: 'n', x: 80, y: 0, kind: 'oncurve', segmentType: 'line' },
          ],
        },
      ],
      components: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { lsb: 0, rsb: 0, width: 700 },
    },
  },
})

const fontData = (): FontData => ({
  glyphs: { A: twoMasterGlyph() },
  glyphOrder: ['A'],
  axes: {
    axes: [
      {
        name: 'Weight',
        label: 'Weight',
        tag: 'wght',
        minValue: 0,
        defaultValue: 0,
        maxValue: 100,
      },
    ],
    mappings: [],
  },
  sources: {
    Light: { id: 'Light', name: 'Light', location: { Weight: 0 } },
    Bold: { id: 'Bold', name: 'Bold', location: { Weight: 100 } },
  },
})

describe('setActiveMasterId convergence', () => {
  afterEach(() => {
    useStore.getState().closeProjectState()
  })

  it('initialises activeMasterId to the default source on load', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    expect(useStore.getState().activeMasterId).toBe('Light')
  })

  it('switching master converges selectedLayerId, editLocation, and glyph active layer', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    useStore.getState().setActiveMasterId('Bold')

    const state = useStore.getState()
    expect(state.activeMasterId).toBe('Bold')
    expect(state.selectedLayerId).toBe('Bold')
    expect(state.editLocation).toEqual({ Weight: 100 })
    expect(state.fontData?.glyphs.A.activeLayerId).toBe('Bold')
  })

  it('setting an intermediate editLocation enters read-only instance mode', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    useStore.getState().setEditLocation({ Weight: 50 })

    let state = useStore.getState()
    expect(state.activeMasterId).toBeNull()
    expect(state.selectedLayerId).toBe('Light')
    expect(state.editLocation).toEqual({ Weight: 50 })

    useStore.getState().setEditLocation({ Weight: 100 })
    state = useStore.getState()
    expect(state.activeMasterId).toBe('Bold')
    expect(state.selectedLayerId).toBe('Bold')
    expect(state.fontData?.glyphs.A.activeLayerId).toBe('Bold')
  })

  it('edits after switching target the new master layer', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    useStore.getState().setActiveMasterId('Bold')
    useStore.getState().updateNodePosition('A', 'p', 'n', { x: 123, y: 0 })

    const layers = useStore.getState().fontData?.glyphs.A.layers
    expect(layers?.Bold.paths[0].nodes[0].x).toBe(123)
    // the other master is untouched
    expect(layers?.Light.paths[0].nodes[0].x).toBe(10)
  })
})

describe('createGlyphMasterLayer (sparse fill)', () => {
  afterEach(() => {
    useStore.getState().closeProjectState()
  })

  const sparseFontData = (): FontData => {
    const data = fontData()
    // Glyph A starts with only the Light master (Bold is sparse).
    delete data.glyphs.A.layers!.Bold
    data.glyphs.A.layerOrder = ['Light']
    return data
  }

  it('creates the missing master seeded from the active layer', () => {
    useStore.getState().loadProjectState('p', 'P', sparseFontData())
    useStore.getState().createGlyphMasterLayer('A', 'Bold')

    const glyph = useStore.getState().fontData?.glyphs.A
    expect(glyph?.layers?.Bold).toBeDefined()
    expect(glyph?.layers?.Bold.type).toBe('master')
    expect(glyph?.layers?.Bold.associatedMasterId).toBe('Bold')
    // seeded from the active (Light) layer
    expect(glyph?.layers?.Bold.paths[0].nodes[0].x).toBe(10)
    expect(glyph?.layerOrder).toContain('Bold')
  })

  it('does not overwrite an existing master layer', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    useStore.getState().createGlyphMasterLayer('A', 'Bold')
    // Bold already existed (x=80) and must be left untouched.
    expect(
      useStore.getState().fontData?.glyphs.A.layers?.Bold.paths[0].nodes[0].x
    ).toBe(80)
  })
})

describe('updateFontSettings source CRUD consistency', () => {
  afterEach(() => {
    useStore.getState().closeProjectState()
  })

  it('drops per-glyph layers and fixes active refs when a source is removed', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    useStore.getState().setActiveMasterId('Bold')
    // Remove the Bold source (keep only Light).
    useStore.getState().updateFontSettings({
      sources: {
        Light: { id: 'Light', name: 'Light', location: { Weight: 0 } },
      },
    })

    const state = useStore.getState()
    const glyph = state.fontData?.glyphs.A
    expect(glyph?.layers?.Bold).toBeUndefined()
    expect(glyph?.layerOrder).not.toContain('Bold')
    expect(glyph?.activeLayerId).toBe('Light')
    expect(state.activeMasterId).toBe('Light')
  })

  it('follows a source rename into the layer display name', () => {
    useStore.getState().loadProjectState('p', 'P', fontData())
    useStore.getState().updateFontSettings({
      sources: {
        Light: { id: 'Light', name: 'Light', location: { Weight: 0 } },
        Bold: { id: 'Bold', name: 'Black', location: { Weight: 100 } },
      },
    })
    expect(useStore.getState().fontData?.glyphs.A.layers?.Bold.name).toBe(
      'Black'
    )
  })

  const loadTwoGlyphs = () => {
    const font = fontData()
    font.glyphs.B = { ...twoMasterGlyph(), id: 'B', name: 'B' }
    font.glyphOrder = ['A', 'B']
    useStore.getState().loadProjectState('p', 'P', font)
  }
  const moveNode = (glyphId: string) => {
    useStore.getState().updateNodePosition(glyphId, 'p', 'n', { x: 333, y: 0 })
    const { layers } = useStore.getState().fontData!.glyphs[glyphId]!
    return ['Light', 'Bold'].map((id) => layers![id]!.paths[0]!.nodes[0]!.x)
  }

  it('edits the shown master of the glyph that is left after a deletion', () => {
    loadTwoGlyphs()
    useStore.getState().setEditorTextState('AB', ['A', 'B'], 2, 1)
    useStore.getState().setActiveMasterId('Bold')
    useStore.getState().deleteGlyphs(['B'])

    expect(useStore.getState().selectedGlyphId).toBe('A')
    expect(moveNode('A')).toEqual([10, 333])
  })

  it('edits the shown master of a pasted glyph', () => {
    loadTwoGlyphs()
    useStore.getState().setSelectedGlyphId('B')
    useStore.getState().setActiveMasterId('Bold')
    const copy = useStore.getState().fontData!.glyphs.A!
    const [pastedId] = useStore.getState().pasteGlyphCopies([copy])

    expect(useStore.getState().selectedGlyphId).toBe(pastedId)
    expect(moveNode(pastedId!)).toEqual([10, 333])
  })

  const store = () => useStore.getState()
  const glyphOf = (glyphId: string) => store().fontData!.glyphs[glyphId]!
  const xOf = (glyphId: string) =>
    Object.fromEntries(
      Object.entries(glyphOf(glyphId).layers!).map(([id, layer]) => [
        id,
        layer.paths[0]!.nodes[0]!.x,
      ])
    )
  const shownOnCanvas = () => {
    const layerGeometryCache = new Map<string, LayerGeometryCacheEntry>()
    const { glyphId } = buildPositionedGlyphs({
      ...store(),
      activeToolId: 'pointer',
      layerGeometryCache,
    }).find(({ isEditing }) => isEditing)!
    const { layerId } = [...layerGeometryCache.values()].find(
      (entry) => entry.glyphId === glyphId
    )!
    return { glyphId, layerId }
  }
  const selectBackupOfB = () => {
    loadTwoGlyphs()
    store().setEditorTextState('AB', ['A', 'B'], 2, 1)
    store().setActiveMasterId('Bold')
    store().createBackupLayer('B')
    const backupId = glyphOf('B').layerOrder!.at(-1)!
    store().setSelectedLayerId(backupId)
    return backupId
  }

  it('shows a selected backup, which edits go to', () => {
    const backupId = selectBackupOfB()

    expect(xOf('B')[backupId]).toBe(80)
    expect(shownOnCanvas()).toEqual({ glyphId: 'B', layerId: backupId })
    moveNode('B')
    expect(xOf('B')).toEqual({ Light: 10, Bold: 80, [backupId]: 333 })
  })

  it('goes back to the shown master with a glyph that has no such backup', () => {
    selectBackupOfB()
    store().setEditorActiveGlyphIndex(0)

    expect(shownOnCanvas()).toEqual({ glyphId: 'A', layerId: 'Bold' })
    expect(moveNode('A')).toEqual([10, 333])
  })

  it('uses a backup for the master that it was made from', () => {
    const backupId = selectBackupOfB()
    moveNode('B')
    store().promoteBackupToMaster('B', backupId)

    expect(xOf('B')).toMatchObject({ Light: 10, Bold: 333 })
    expect(store().selectedLayerId).toBe('Bold')
    expect(shownOnCanvas().layerId).toBe('Bold')
  })

  it('edits the shown master after a backup is deleted and brought back', () => {
    const backupId = selectBackupOfB()
    store().deleteBackupLayer('B', backupId)
    expect(store().selectedLayerId).toBe('Bold')

    useStore.temporal.getState().undo()
    expect(moveNode('B')).toEqual([10, 333])
    expect(xOf('B')[backupId]).toBe(80)
  })

  it('gives a new glyph the shown master while a backup is selected', () => {
    selectBackupOfB()
    store().addGlyphs([{ id: 'C', name: 'C' }])

    expect(glyphOf('C').layerOrder).toEqual(['Bold'])
  })

  it('stays with the glyph when an earlier one leaves the line', () => {
    for (const remove of [
      () => store().deleteGlyphs(['A']),
      () => store().removeGlyphFromEditor('A'),
    ]) {
      loadTwoGlyphs()
      store().setEditorTextState('AB', ['A', 'B'], 2, 1)
      store().setActiveMasterId('Bold')
      remove()

      expect(store().selectedGlyphId).toBe('B')
      expect(shownOnCanvas()).toEqual({ glyphId: 'B', layerId: 'Bold' })
    }
  })

  it('transforms the shown master of all selected glyphs', () => {
    loadTwoGlyphs()
    store().setActiveMasterId('Bold')
    store().applyBatchNodePositions(
      ['A', 'B'].map((glyphId) => ({
        glyphId,
        updates: [{ pathId: 'p', nodeId: 'n', newPos: { x: 5, y: 0 } }],
      }))
    )

    expect([xOf('A'), xOf('B')]).toEqual([
      { Light: 10, Bold: 5 },
      { Light: 10, Bold: 5 },
    ])
  })

  const masterAt = (id: string, Weight: number) => ({
    id,
    name: id,
    location: { Weight },
  })

  it('stays with the shown master when an axis rename is undone', () => {
    loadTwoGlyphs()
    store().setEditorTextState('A', ['A'], 1, 0)
    store().setActiveMasterId('Bold')
    const [weight] = store().fontData!.axes!.axes
    store().updateFontSettings(
      {
        axes: { axes: [{ ...weight!, name: 'Wt' }], mappings: [] },
        sources: {
          Light: { ...masterAt('Light', 0), location: { Wt: 0 } },
          Bold: { ...masterAt('Bold', 100), location: { Wt: 100 } },
        },
      },
      { Weight: 'Wt' }
    )
    useStore.temporal.getState().undo()

    expect(store().editLocation).toEqual({ Weight: 100 })
    expect(moveNode('A')).toEqual([10, 333])
  })

  it('stays with the shown master when masters are moved, and moved back', () => {
    loadTwoGlyphs()
    store().setEditorTextState('A', ['A'], 1, 0)
    store().setActiveMasterId('Bold')
    store().updateFontSettings({
      sources: { Light: masterAt('Light', 100), Bold: masterAt('Bold', 0) },
    })
    expect(shownOnCanvas().layerId).toBe('Bold')
    expect(moveNode('A')).toEqual([10, 333])

    useStore.temporal.getState().undo()
    useStore.temporal.getState().undo()
    expect(shownOnCanvas().layerId).toBe('Bold')
    expect(glyphOf('A').activeLayerId).toBe('Bold')
  })

  it('shows either of two masters at one place', () => {
    loadTwoGlyphs()
    store().setEditorTextState('A', ['A'], 1, 0)
    store().updateFontSettings({
      sources: { Light: masterAt('Light', 100), Bold: masterAt('Bold', 100) },
    })
    for (const id of ['Bold', 'Light']) {
      store().setActiveMasterId(id)
      expect(shownOnCanvas().layerId).toBe(id)
      expect(glyphOf('A').activeLayerId).toBe(id)
    }
  })

  const undo = () => useStore.temporal.getState().undo()
  const redo = () => useStore.temporal.getState().redo()

  it('undoes and redoes edits in the master that they were made in', () => {
    loadTwoGlyphs()
    store().setEditorTextState('A', ['A'], 1, 0)
    moveNode('A')
    store().setActiveMasterId('Bold')
    moveNode('A')
    store().setActiveMasterId('Light')

    undo()
    expect(xOf('A')).toEqual({ Light: 333, Bold: 80 })
    expect(shownOnCanvas().layerId).toBe('Bold')
    expect(store().activeMasterId).toBe('Bold')
    undo()
    expect(xOf('A')).toEqual({ Light: 10, Bold: 80 })
    expect(shownOnCanvas().layerId).toBe('Light')
    redo()
    redo()
    expect(xOf('A')).toEqual({ Light: 333, Bold: 333 })
    expect(shownOnCanvas().layerId).toBe('Bold')
    expect(moveNode('A')).toEqual([333, 333])
  })

  it('undoes an edit of a backup after going back to the master', () => {
    const backupId = selectBackupOfB()
    moveNode('B')
    store().setActiveMasterId('Bold')

    undo()
    expect(xOf('B')).toEqual({ Light: 10, Bold: 80, [backupId]: 80 })
    expect(shownOnCanvas().layerId).toBe(backupId)
  })

  it('stays in the shown master when an undone step changed it too', () => {
    loadTwoGlyphs()
    store().setEditorTextState('A', ['A'], 1, 0)
    useStore.setState((state) => {
      for (const layer of Object.values(state.fontData!.glyphs.A!.layers!)) {
        layer.paths = []
      }
    })
    store().setActiveMasterId('Bold')

    undo()
    expect(xOf('A')).toEqual({ Light: 10, Bold: 80 })
    expect(shownOnCanvas().layerId).toBe('Bold')
  })

  const LIGHT_ONLY = { Light: masterAt('Light', 0) }

  it('keeps an existing master shown when a new one is undone', () => {
    const { Light, Bold } = fontData().sources!
    const single = fontData()
    delete single.glyphs.A!.layers!.Bold
    single.sources = { Light: Light! }
    store().loadProjectState('p', 'P', single)
    store().updateFontSettings({ sources: { Light: Light!, Bold: Bold! } })
    useStore.setState({ activeMasterId: 'Bold', selectedLayerId: 'Bold' })

    undo()
    expect(store().activeMasterId).toBe('Light')
    expect(store().selectedLayerId).toBe('Light')
    store().addGlyphs([{ id: 'C', name: 'C' }])
    expect(glyphOf('C').layerOrder).toEqual(['Light'])
  })

  it('cannot undo or redo a change of the masters after switching', () => {
    loadTwoGlyphs()
    moveNode('A')
    store().updateFontSettings({ sources: LIGHT_ONLY })
    undo()
    store().setActiveMasterId('Bold')
    redo()
    expect(Object.keys(store().fontData!.sources!)).toEqual(['Light', 'Bold'])
    undo()
    expect(xOf('A')).toEqual({ Light: 10, Bold: 80 })
  })

  it('shows the master of an undone change to other glyphs', () => {
    loadTwoGlyphs()
    store().setSelectedGlyphId('A')
    store().setActiveMasterId('Bold')
    store().applyBatchNodePositions([
      {
        glyphId: 'B',
        updates: [{ pathId: 'p', nodeId: 'n', newPos: { x: 5, y: 0 } }],
      },
    ])
    store().setActiveMasterId('Light')

    undo()
    expect(xOf('B')).toEqual({ Light: 10, Bold: 80 })
    expect(store().activeMasterId).toBe('Bold')
  })

  it('shows the master of undone kerning', () => {
    loadTwoGlyphs()
    useStore.setState((state) => {
      state.fontData!.kerningPairsByMaster = { Light: [], Bold: [] }
    })
    const pair = [
      { type: 'glyph', value: 'A' },
      { type: 'glyph', value: 'B' },
    ] as never[]
    store().setActiveMasterId('Bold')
    store().upsertKerningPair(pair[0]!, pair[1]!, -20)
    store().setActiveMasterId('Light')

    undo()
    expect(store().fontData!.kerningPairsByMaster!.Bold).toEqual([])
    expect(store().activeMasterId).toBe('Bold')
  })

  const glyphSide = (glyph: string) => ({ glyph })
  const loadKerning = () => {
    loadTwoGlyphs()
    const pair = { left: glyphSide('A'), right: glyphSide('B'), value: -10 }
    useStore.setState((state) => {
      state.fontData!.kerningPairs = [pair]
      state.fontData!.kerningPairsByMaster = { Bold: [pair] }
    })
    useStore.temporal.getState().clear()
  }
  const kernAB = (value: number) =>
    store().upsertKerningPair(glyphSide('A'), glyphSide('B'), value)

  it('shows the default master of undone kerning', () => {
    loadKerning()
    kernAB(-30)
    store().setActiveMasterId('Bold')

    undo()
    expect(store().fontData!.kerningPairs![0]!.value).toBe(-10)
    expect(store().activeMasterId).toBe('Light')
  })

  it('stays in the default master when undone kerning changed in all', () => {
    loadKerning()
    useStore.setState((state) => {
      state.fontData!.kerningPairs = []
      state.fontData!.kerningPairsByMaster = { Bold: [] }
    })

    undo()
    expect(store().fontData!.kerningPairsByMaster!.Bold).toHaveLength(1)
    expect(store().activeMasterId).toBe('Light')
  })

  it('stays in the shown master when a rename of another is undone', () => {
    loadTwoGlyphs()
    store().updateFontSettings({
      sources: { ...LIGHT_ONLY, Bold: { ...masterAt('Bold', 100), name: 'B' } },
    })

    undo()
    expect(store().activeMasterId).toBe('Light')
  })

  it('leaves an interpolated instance to show the undone change', () => {
    loadTwoGlyphs()
    store().setEditorTextState('A', ['A'], 1, 0)
    moveNode('A')
    store().setEditLocation({ Weight: 50 })

    undo()
    expect(store().activeMasterId).toBe('Light')
    expect(store().editLocation).toEqual({ Weight: 0 })
  })
})
