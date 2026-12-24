import { beforeEach, describe, expect, it } from 'vitest'
import type { FontData, GlyphLayerData, PathData, PathNode } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { listPoints, on } from '@/lib/curves/testOutlines'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { listGlyphFaults, planGlyphFix } from '@/lib/qualityCheck/glyphFaults'
import { getStroke, withStroke, type Stroke } from '@/lib/strokes/stroke'
import { outlineStroke } from '@/lib/strokes/strokeOutline'
import { useStore } from '@/store'
import { useContourLocks } from '@/store/contourLocks'

const box = (x0: number, y0: number, x1: number, y1: number) => [
  on(x0, y0),
  on(x1, y0),
  on(x1, y1),
  on(x0, y1),
]
const makeLayer = (
  id: string,
  outlines: PathNode[][],
  type: GlyphLayerData['type'] = 'master'
): GlyphLayerData => ({
  id,
  name: id,
  type,
  associatedMasterId: type === 'master' ? id : 'light',
  paths: outlines.map((nodes, index) => ({
    id: `${id}-${index}`,
    closed: true,
    nodes: nodes.map((node, at) => ({ ...node, id: `${id}${at}` })),
  })),
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})
const load = (...layers: GlyphLayerData[]) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphOrder: ['A'],
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: layers[0]!.id,
        layerOrder: layers.map(({ id }) => id),
        layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
      },
    },
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: 'Weight',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
      ],
      mappings: [],
    },
    sources: {
      light: { id: 'light', name: 'Light', location: { Weight: 0 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 100 } },
    },
  } as unknown as FontData)
  store().setSelectedGlyphId('A')
  store().setActiveMasterId(layers[0]!.id)
  useStore.temporal.getState().clear()
}
const store = () => useStore.getState()
const glyph = () => store().fontData!.glyphs.A!
const pathsOf = (id: string) => glyph().layers![id]!.paths
const faults = () => listGlyphFaults(store().fontData, glyph())
const fixFirst = () => store().fixOutlineFault('A', faults()[0]!.id)
const expectAlike = () =>
  expect(
    haveCompatiblePaths(glyph().layers!.light!, glyph().layers!.bold!)
  ).toBe(true)
const undoSteps = () => useStore.temporal.getState().pastStates.length

const NEARLY = [on(100, 0), on(700, 1), on(700, 60), on(100, 60)]

beforeEach(() => setKeepsMastersAlike(true))

it('takes the extra copy out of every master, in one undo step', () => {
  const light = box(0, 0, 300, 60)
  const bold = box(0, 0, 300, 120)
  load(
    makeLayer('light', [light, light]),
    makeLayer('bold', [bold, bold]),
    makeLayer('backup', [light, light], 'backup')
  )
  const before = store().fontData
  expect(fixFirst()).toBe(true)
  expect(pathsOf('light')).toHaveLength(1)
  expect(pathsOf('bold')).toHaveLength(1)
  expect(pathsOf('backup')).toHaveLength(2)
  expect(store().masterEdit).toMatchObject({
    layers: [{ id: 'bold' }],
    missedIds: [],
  })
  expect(undoSteps()).toBe(1)
  useStore.temporal.getState().undo()
  expect(store().fontData!.glyphs.A!.layers).toEqual(before!.glyphs.A!.layers)
})

it('changes only the open master where masters need not stay alike', () => {
  setKeepsMastersAlike(false)
  const nodes = box(0, 0, 300, 60)
  load(makeLayer('light', [nodes, nodes]), makeLayer('bold', [nodes, nodes]))
  fixFirst()
  expect(pathsOf('light')).toHaveLength(1)
  expect(pathsOf('bold')).toHaveLength(2)
})

it('makes an edge level where it is off and leaves exact masters alone', () => {
  load(makeLayer('light', [NEARLY]), makeLayer('bold', [box(100, 0, 700, 120)]))
  const bold = pathsOf('bold')
  fixFirst()
  expect(listPoints(pathsOf('light')[0]!).slice(0, 2)).toEqual([
    [100, 0],
    [700, 0],
  ])
  expect(pathsOf('bold')).toBe(bold)
  expect(store().masterEdit?.layers ?? []).toEqual([])
  expect(store().masterEdit?.missedIds ?? []).toEqual([])

  load(makeLayer('light', [NEARLY]), makeLayer('bold', [NEARLY]))
  fixFirst()
  expect(pathsOf('bold')[0]!.nodes[1]).toMatchObject({ y: 0 })
  expect(store().masterEdit?.layers).toHaveLength(1)
})

it('cuts a spike alike where its sides meet exactly in one master only', () => {
  const light = [
    on(0, 0),
    on(200, 0),
    on(200, 80),
    on(200, 300),
    on(200, 80),
    on(0, 80),
  ]
  const bold = [
    on(0, 0),
    on(220, 0),
    on(220, 90),
    on(220, 300),
    on(219.5, 90),
    on(0, 90),
  ]
  load(makeLayer('light', [light]), makeLayer('bold', [bold]))
  expect(faults()).toHaveLength(1)
  expect(fixFirst()).toBe(true)
  expectAlike()
})

describe('with live strokes', () => {
  const strokePath = (id: string, weight: number): PathData => {
    const stroke: Stroke = {
      line: [
        { kind: 'oncurve', x: 0, y: 400 },
        { kind: 'oncurve', x: 900, y: 400 },
      ],
      weight: { x: weight, y: weight },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    }
    const nodes = outlineStroke(stroke, { kind: 'cubic' })!.map(
      (node, index) => ({ ...node, id: `s${index}` })
    )
    return withStroke({ id, closed: true, nodes: [] }, nodes, stroke)
  }
  const withPaths = (id: string, paths: PathData[]) => ({
    ...makeLayer(id, []),
    paths,
  })
  const areaOf = (nodes: PathNode[]) =>
    nodes.reduce((sum, node, index) => {
      const next = nodes[(index + 1) % nodes.length]!
      return sum + node.x * next.y - next.x * node.y
    }, 0)

  it('turns a contour that one covers in every master', () => {
    const master = (id: string, weight: number) => {
      const stroke = strokePath(`${id}s`, weight)
      const nodes = box(300, 380, 500, 420).map((node, index) => ({
        ...node,
        id: `i${index}`,
      }))
      return withPaths(id, [
        stroke,
        {
          id: `${id}i`,
          closed: true,
          nodes:
            areaOf(stroke.nodes) * areaOf(nodes) > 0
              ? nodes
              : nodes.toReversed(),
        },
      ])
    }
    load(master('light', 100), master('bold', 160))
    const before = listPoints(pathsOf('light')[1]!)
    expect(fixFirst()).toBe(true)
    expect(listPoints(pathsOf('light')[1]!)).not.toEqual(before)
    expect(listPoints(pathsOf('bold')[1]!)).toEqual(
      listPoints(pathsOf('light')[1]!)
    )
    expect(store().masterEdit?.layers).toHaveLength(1)
  })

  it.each([true, false])('removes a copy in every master', (isLive) => {
    const copyOf = ({ stroke, ...rest }: PathData, id: string): PathData => ({
      ...rest,
      ...(isLive && { stroke }),
      id,
    })
    const master = (id: string, weight: number) => {
      const stroke = strokePath(`${id}1`, weight)
      return withPaths(id, [copyOf(stroke, `${id}2`), stroke])
    }
    load(master('light', 100), master('bold', 160))
    expect(fixFirst()).toBe(true)
    for (const id of ['light', 'bold']) {
      expect(pathsOf(id)).toHaveLength(1)
      expect(getStroke(pathsOf(id)[0]!)).not.toBeNull()
    }
  })
})

it('leaves a master with other contours as it is', () => {
  const nodes = box(0, 0, 300, 60)
  load(
    makeLayer('light', [nodes, nodes]),
    makeLayer('bold', [nodes, nodes, box(500, 0, 900, 90)])
  )
  fixFirst()
  expect(pathsOf('light')).toHaveLength(1)
  expect(pathsOf('bold')).toHaveLength(3)
})

it('does nothing for a fault that is gone', () => {
  load(makeLayer('light', [NEARLY]))
  const { id } = faults()[0]!
  store().fixOutlineFault('A', id)
  const { fontData } = store()
  expect(store().fixOutlineFault('A', id)).toBe(false)
  expect(store().fontData).toBe(fontData)
  expect(undoSteps()).toBe(1)
})

describe('a hole that only one master fills', () => {
  const outer = box(0, 0, 900, 900)
  const hole = box(300, 300, 600, 600)
  const good = makeLayer('light', [outer, hole.toReversed()])
  const bad = makeLayer('bold', [outer, hole])

  it('is told in the other master too, where it is', () => {
    load(good, bad)
    expect(faults()).toMatchObject([
      {
        kind: 'covered',
        pathId: 'light-1',
        elsewhere: { masterId: 'bold', masterName: 'Bold' },
      },
    ])
    expect(planGlyphFix(store().fontData, glyph(), faults()[0]!)).toBeNull()

    const { masterId, faultId } = faults()[0]!.elsewhere!
    store().setActiveMasterId(masterId)
    expect(faults()).toMatchObject([{ id: faultId, elsewhere: null }])
    expect(fixFirst()).toBe(true)
    expect(faults()).toEqual([])
    store().setActiveMasterId('light')
    expect(faults()).toEqual([])
  })

  it('is told once where it is open, and not for masters drawn otherwise', () => {
    load(bad, good)
    expect(faults()).toMatchObject([{ elsewhere: null }])
    load(good, makeLayer('bold', [outer, hole, box(10, 10, 60, 60)]))
    expect(faults()).toEqual([])
    load(good, makeLayer('bold', [outer.toReversed(), hole]))
    expect(faults()).toEqual([])
  })
})

it('does not change a contour that is locked in the other master alone', () => {
  const nearly = [on(0, 0), on(600, 1), on(600, 60), on(0, 60)]
  load(makeLayer('light', [nearly]), makeLayer('bold', [nearly]))
  const { projectId, projectLoadCount } = store()
  const before = glyph()
  useContourLocks.setState({
    loadKey: `${projectId}:${projectLoadCount}`,
    glyphs: { A: { layers: { bold: ['bold-0'] }, isIsolated: false } },
  })
  expect(fixFirst()).toBe(false)
  expect(glyph()).toBe(before)
  useContourLocks.setState({ glyphs: {} })
  expect(fixFirst()).toBe(true)
})
