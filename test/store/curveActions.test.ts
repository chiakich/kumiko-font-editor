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
      otherLayers: 1,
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
})
