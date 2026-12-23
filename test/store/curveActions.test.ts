import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getGlyphLayer, type GlyphData, type GlyphLayerData } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { curve, listPoints, makePath, off, on } from '@/lib/curves/testOutlines'
import { useStore } from '@/store'

const makeLayer = (id: string, height: number): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [
    {
      ...makePath([
        on(0, 0),
        off(0, height),
        off(300, height),
        curve(300, 0),
        on(200, 0),
      ]),
      id: 'p',
    },
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 400, lsb: 0, rsb: 0 },
})

const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'light',
  layerOrder: ['light', 'bold'],
  layers: { light: makeLayer('light', 200), bold: makeLayer('bold', 260) },
})

const store = () => useStore.getState()
const undoSteps = () => useStore.temporal.getState().pastStates.length
const layerOf = (glyphId: string, layerId = 'light') =>
  store().fontData!.glyphs[glyphId]!.layers![layerId]!
const boundsOf = ({ paths }: GlyphLayerData) => ({
  xMax: Math.max(...paths.flatMap(({ nodes }) => nodes.map(({ x }) => x))),
})
const keyOf = (glyphId: string, index: number) =>
  `p:${layerOf(glyphId).paths[0]!.nodes[index]!.id}`

describe('curve actions', () => {
  beforeEach(() => {
    store().loadProjectState('project-a', 'Project A', {
      glyphs: { A: makeGlyph('A'), B: makeGlyph('B'), C: makeGlyph('C') },
    })
    useStore.temporal.getState().clear()
  })
  afterEach(() => {
    store().closeProjectState()
  })

  it('edits many glyphs and their masters in one undo step', () => {
    const before = store().fontData
    const result = store().editCurves(['A', 'B', 'B', 'none'], 'extremes')
    expect(result).toEqual({
      glyphs: 2,
      changed: 2,
      removed: 0,
      smoothed: 0,
      otherLayers: 2,
    })
    for (const id of ['A', 'B']) {
      expect(layerOf(id).paths[0]!.nodes).toHaveLength(8)
      expect(haveCompatiblePaths(layerOf(id), layerOf(id, 'bold'))).toBe(true)
    }
    expect(layerOf('C')).toBe(before!.glyphs.C!.layers!.light)
    expect([...store().dirtyGlyphIds].sort()).toEqual(['A', 'B'])
    expect(undoSteps()).toBe(1)
    useStore.temporal.getState().undo()
    expect(layerOf('A').paths).toEqual(before!.glyphs.A!.layers!.light!.paths)
    expect(layerOf('B', 'bold').paths).toEqual(
      before!.glyphs.B!.layers!.bold!.paths
    )
  })

  it('leaves no trace when nothing needs a change', () => {
    store().editCurves(['A'], 'extremes')
    const state = store()
    const steps = undoSteps()
    expect(state.editCurves(['A'], 'extremes').glyphs).toBe(0)
    expect(store().fontData).toBe(state.fontData)
    expect(undoSteps()).toBe(steps)
  })

  it('keeps only points in the selection that still exist', () => {
    const [start, spare] = [keyOf('A', 0), keyOf('A', 4)]
    store().setSelectedNodeIds([start, spare])
    const selection = { nodeIds: [start, spare], segment: null }
    expect(store().editCurves(['A'], 'clean', selection)).toMatchObject({
      glyphs: 1,
      removed: 1,
    })
    expect(store().selectedNodeIds).toEqual([start])
  })

  it('deletes a point on a curve and keeps the shape, in one step', () => {
    store().editCurves(['A'], 'extremes')
    const added = layerOf('A').paths[0]!.nodes[3]!
    useStore.temporal.getState().clear()
    store().deleteSelectedNodesKeepingShape('A', [`p:${added.id}`])
    const [path] = getGlyphLayer(store().fontData!.glyphs.A, null)!.paths
    const [, first, second] = listPoints(path!)
    expect(Math.abs(first![1]! - 200)).toBeLessThanOrEqual(2)
    expect(Math.abs(second![1]! - 200)).toBeLessThanOrEqual(2)
    expect(path!.nodes).toHaveLength(5)
    expect(layerOf('A').metrics.rsb).toBe(100)
    expect(undoSteps()).toBe(1)
    expect(store().selectedNodeIds).toEqual([])
  })

  it('deletes from paths with loose handles as before', () => {
    const open = makePath(
      [on(0, 0), off(0, 50), off(50, 100), curve(100, 100), off(150, 100)],
      false
    )
    const handles = makePath([off(0, 0), off(9, 0), off(9, 9), off(0, 9)])
    store().createPath('A', open)
    store().createPath('A', handles)
    store().deleteSelectedNodesKeepingShape('A', [
      `${open.id}:${open.nodes[3]!.id}`,
      `${handles.id}:${handles.nodes[0]!.id}`,
    ])
    const [first, second] = layerOf('A').paths.slice(1)
    expect(listPoints(first!)).toEqual([[0, 0]])
    expect(second!.nodes).toHaveLength(3)
  })

  it('works on what is selected and ignores points that are gone', () => {
    const gone = { nodeIds: ['p:gone'], segment: null }
    expect(store().editCurves(['A'], 'extremes', gone).changed).toBe(1)
  })

  it.each(['deleteSelectedNodes', 'deleteSelectedNodesKeepingShape'] as const)(
    'changes nothing when %s gets only points that are gone',
    (name) => {
      store().editCurves(['A'], 'extremes')
      useStore.temporal.getState().undo()
      const before = store().fontData
      const steps = undoSteps()
      store()[name]('A', ['p:gone', 'gone:n1'])
      expect(store().fontData).toBe(before)
      expect(undoSteps()).toBe(steps)
      expect(useStore.temporal.getState().futureStates).toHaveLength(1)

      store()[name]('A', ['p:gone', keyOf('A', 4)])
      expect(layerOf('A').paths[0]!.nodes).toHaveLength(4)
      expect(undoSteps()).toBe(steps + 1)
    }
  )

  it('leaves the side bearings of a glyph with components', () => {
    const edit = (state: ReturnType<typeof store>) => {
      const layer = state.fontData!.glyphs.A!.layers!.light!
      layer.componentRefs = [{ id: 'c', glyphId: 'B', x: 300, y: 0 }] as never[]
      layer.metrics = { width: 700, lsb: 0, rsb: 100 }
    }
    useStore.setState(edit)
    store().editCurves(['A'], 'extremes')
    store().deleteSelectedNodesKeepingShape('A', [keyOf('A', 2)])
    expect(layerOf('A').metrics).toEqual({ width: 700, lsb: 0, rsb: 100 })
  })

  it('changes the master of a one-master font, not an open backup', () => {
    const glyph = makeGlyph('A')
    const { light } = glyph.layers!
    glyph.layers = {
      light: light!,
      old: {
        ...makeLayer('old', 300),
        type: 'backup',
        associatedMasterId: 'light',
      },
    }
    glyph.layerOrder = ['light', 'old']
    glyph.activeLayerId = 'old'
    store().loadProjectState('project-b', 'Project B', { glyphs: { A: glyph } })
    expect(store().activeMasterId).toBeNull()

    expect(store().editCurves(['A'], 'extremes').glyphs).toBe(1)
    expect(layerOf('A').paths[0]!.nodes).toHaveLength(8)
    const nodeId = layerOf('A', 'old').paths[0]!.nodes[0]!.id
    store().applyBatchNodePositions([
      {
        glyphId: 'A',
        updates: [
          {
            pathId: 'p',
            nodeId: layerOf('A').paths[0]!.nodes[0]!.id,
            newPos: { x: -5, y: 0 },
          },
          { pathId: 'p', nodeId, newPos: { x: -5, y: 0 } },
        ],
      },
    ])
    expect(layerOf('A').paths[0]!.nodes[0]!.x).toBe(-5)
    expect(layerOf('A', 'old').paths[0]!.nodes).toHaveLength(5)
    expect(layerOf('A', 'old').paths[0]!.nodes[0]!.x).toBe(0)

    const backup = layerOf('A', 'old')
    const { xMax } = boundsOf(layerOf('A'))
    store().applyBatchOutlineOffset(['A'], 10)
    expect(boundsOf(layerOf('A')).xMax).toBeCloseTo(xMax + 10, 0)
    expect(layerOf('A', 'old')).toBe(backup)
  })
})
