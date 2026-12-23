import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FontData, GlyphLayerData, PathData, PathNode } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import {
  curve,
  listPoints,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'
import { buildBooleanOperationPaths } from '@/lib/pathBooleanOperations'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { useStore } from '@/store'

vi.mock('@/lib/pathBooleanOperations', () => ({
  buildBooleanOperationPaths: vi.fn(),
  withWholeShapes: (_paths: unknown, pathIds: string[]) => new Set(pathIds),
}))

// Some files number the points of every path anew, others name each point.
const name = (nodes: PathNode[], prefix = 'n') =>
  nodes.map((node, index) => ({ ...node, id: `${prefix}${index}` }))
const box = (x0: number, y0: number, x1: number, y1: number) => [
  on(x0, y0),
  on(x1, y0),
  on(x1, y1),
  on(x0, y1),
]
const arch = (width: number, height: number) => [
  on(0, 0),
  off(0, height),
  off(width, height),
  curve(width, 0),
]

const makeLayer = (
  id: string,
  outlines: PathNode[][],
  layer: Partial<GlyphLayerData> = {}
): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: outlines.map((nodes, index) => ({
    id: id === 'light' ? `p${index}` : `${id}-${index}`,
    closed: true,
    nodes: name(nodes, id === 'bold' ? 'b' : 'n'),
  })),
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
  ...layer,
})

const WEIGHT = {
  name: 'Weight',
  tag: 'wght',
  label: 'Weight',
  minValue: 100,
  defaultValue: 100,
  maxValue: 900,
}
const makeFont = (layers: GlyphLayerData[], font: Partial<FontData> = {}) =>
  ({
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: layers[0]!.id,
        layerOrder: layers.map(({ id }) => id),
        layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
      },
    },
    axes: { axes: [WEIGHT], mappings: [], elidedFallbackName: '' },
    sources: Object.fromEntries(
      ['light', 'medium', 'bold'].map((id, index) => [
        id,
        { id, name: id, location: { Weight: 100 + index * 400 } },
      ])
    ),
    ...font,
  }) as unknown as FontData

const LIGHT = [arch(300, 200), box(400, 0, 500, 100)]
const MEDIUM = [arch(320, 240), box(390, 0, 530, 120)]
const BOLD = [arch(340, 280), box(380, -10, 560, 140)]

const store = () => useStore.getState()
const showLayer = (id: string) => {
  store().setSelectedGlyphId('A')
  store().setActiveMasterId(id)
}
const undoSteps = () => useStore.temporal.getState().pastStates.length
const layerOf = (id: string) => store().fontData!.glyphs.A!.layers![id]!
const pathOf = (id: string, index: number): PathData =>
  layerOf(id).paths[index]!
const pointsOf = (id: string, index: number) => listPoints(pathOf(id, index))
const typesOf = (id: string, index: number) =>
  pathOf(id, index).nodes.map((node) =>
    node.kind === 'oncurve' ? node.segmentType : 'off'
  )
const load = (layers: GlyphLayerData[], font?: Partial<FontData>) => {
  store().loadProjectState('project-a', 'Project A', makeFont(layers, font))
  useStore.temporal.getState().clear()
}
const expectAlike = (...ids: string[]) => {
  for (const id of ids) {
    expect(haveCompatiblePaths(layerOf('light'), layerOf(id))).toBe(true)
  }
}

beforeEach(() => {
  setKeepsMastersAlike(true)
  load([
    makeLayer('light', LIGHT),
    makeLayer('medium', MEDIUM),
    makeLayer('bold', BOLD),
    makeLayer('backup', LIGHT, {
      type: 'backup',
      associatedMasterId: 'light',
    }),
  ])
})
afterEach(() => {
  store().closeProjectState()
})

describe('edits that all masters follow', () => {
  it('adds a point at the same part of the way, in one undo step', () => {
    const before = store().fontData!
    const nodeId = store().insertPoint('A', 'p1', {
      segment: 0,
      curve: 0,
      t: 0.25,
    })
    expect(pathOf('light', 1).nodes[1]!.id).toBe(nodeId)
    expect(pointsOf('light', 1)[1]).toEqual([425, 0])
    expect(pointsOf('medium', 1)[1]).toEqual([425, 0])
    expect(pointsOf('bold', 1)[1]).toEqual([425, -10])
    expectAlike('medium', 'bold')
    // What was not edited stays the same object, and backups stay as they are.
    expect(pathOf('bold', 0)).toBe(before.glyphs.A!.layers!.bold!.paths[0])
    expect(layerOf('backup')).toBe(before.glyphs.A!.layers!.backup)
    expect(pathOf('bold', 1).nodes[0]!.id).toBe('b0')
    expect(store().masterEdit!.layers.map(({ id }) => id)).toEqual([
      'medium',
      'bold',
    ])
    expect(store().dirtyGlyphIds).toContain('A')
    expect(undoSteps()).toBe(1)
    useStore.temporal.getState().undo()
    expect(store().fontData!.glyphs.A).toEqual(before.glyphs.A)
  })

  it('keeps the pull of a new point to the open master', () => {
    const bold = pathOf('bold', 0)
    store().insertPoint(
      'A',
      'p0',
      { segment: 0, curve: 0, t: 0.5 },
      { x: 0, y: 40 }
    )
    expect(pointsOf('light', 0)[3]).toEqual([150, 190])
    expectAlike('bold')
    expect(measureChange(bold, pathOf('bold', 0))).toBeLessThan(1.5)
  })

  it('deletes the same points, whatever their ids', () => {
    store().deleteSelectedNodes('A', ['p1:n2'])
    expect(pointsOf('bold', 1)).toEqual([
      [380, -10],
      [560, -10],
      [380, 140],
    ])
    expect(pathOf('bold', 0).nodes).toHaveLength(4)
    store().deleteSelectedNodesKeepingShape('A', ['p1:n1'])
    expect(pathOf('medium', 1).nodes).toHaveLength(2)
    store().deleteSelectedNodes('A', ['p1:n0', 'p1:n3'])
    expect(layerOf('bold').paths).toHaveLength(1)
    expectAlike('medium', 'bold')
    expect(undoSteps()).toBe(3)
  })

  it('makes curves of the same lines', () => {
    const handles = store().convertLineSegmentToCurve('A', 'p1', 'n3', 'n0')
    expect(
      pathOf('light', 1)
        .nodes.slice(4)
        .map(({ id }) => id)
    ).toEqual(handles)
    expect(typesOf('bold', 1)).toEqual([
      'cubic',
      'line',
      'line',
      'line',
      'off',
      'off',
    ])
    expectAlike('medium', 'bold')
  })

  it('reverses and turns contours without a change of the shape', () => {
    const before = ['light', 'bold'].map((id) => pathOf(id, 0))
    store().reversePaths('A', ['p0'])
    expect(typesOf('light', 0)).toEqual(['line', 'off', 'off', 'cubic'])
    store().setStartPoint('A', 'p0', 'n0')
    ;['light', 'bold'].forEach((id, index) => {
      expect(pointsOf(id, 0)[0]).toEqual([0, 0])
      expect(measureChange(before[index]!, pathOf(id, 0))).toBeLessThan(0.1)
    })
    expectAlike('medium', 'bold')
  })

  it('cuts and joins outlines alike', () => {
    store().cutPaths('A', (path) =>
      path.id === 'p1'
        ? {
            pieces: [
              { id: 'a', closed: false, nodes: path.nodes.slice(0, 2) },
              { id: 'b', closed: false, nodes: path.nodes.slice(2) },
            ],
            selectedNodeIds: ['a:n1'],
          }
        : null
    )
    expect(layerOf('bold').paths).toHaveLength(3)
    expectAlike('medium', 'bold')
    const joined = store().connectOpenPaths('A', 'a', 'n1', 'b', 'n2')
    expect(joined).toEqual({ pathId: 'a', nodeIds: ['n0', 'n1', 'n2', 'n3'] })
    store().closePath('A', 'a')
    expect(pointsOf('bold', 1)).toEqual(listPoints({ nodes: BOLD[1] } as never))
    expectAlike('medium', 'bold')
    expect(undoSteps()).toBe(3)
  })

  it('takes a union only when it has the same points', () => {
    const union = vi.mocked(buildBooleanOperationPaths)
    const combine = (order: number) => {
      load([makeLayer('light', LIGHT), makeLayer('bold', BOLD)])
      union.mockImplementation(([one, two]) => {
        const paths = [
          { ...one!, id: 'one' },
          { ...two!, id: 'two' },
        ]
        // The result follows the shapes, not the order of the paths.
        return one!.nodes[2]!.x > 300 && order ? paths.toReversed() : paths
      })
      store().applyPathBooleanOperation('A', ['p0', 'p1'], 'union')
    }
    for (const order of [0, 1]) {
      combine(order)
      expect(pointsOf('bold', 0)[1]).toEqual([0, 280])
      expectAlike('bold')
    }
    load([makeLayer('light', LIGHT), makeLayer('bold', BOLD)])
    union.mockImplementation(([one, two]) =>
      one!.nodes[2]!.x > 300
        ? [one!]
        : [one!, two!].map((path) => ({ ...path }))
    )
    const { bold } = store().fontData!.glyphs.A!.layers!
    store().applyPathBooleanOperation('A', ['p0', 'p1'], 'union')
    expect(layerOf('bold')).toBe(bold)
    expect(store().masterEdit).toMatchObject({
      layers: [],
      missedIds: ['bold'],
    })
  })

  it('works on TrueType curves', () => {
    const outline = (d: number) => [
      on(0, 0),
      off(0, 100 + d),
      off(100, 200 + d),
      off(200 + d, 200 + d),
      quad(300 + d, 100),
    ]
    load([makeLayer('light', [outline(0)]), makeLayer('bold', [outline(40)])])
    const before = pathOf('bold', 0)
    store().insertPoint('A', 'p0', { segment: 0, curve: 1, t: 0.5 })
    expect(pathOf('light', 0).nodes.length).toBeGreaterThan(5)
    expectAlike('bold')
    expect(measureChange(before, pathOf('bold', 0))).toBeLessThan(1.5)
  })
})

describe('TrueType curves with points left out', () => {
  const bow = (width: number, rise: number) => [
    on(0, 0),
    off(0, rise),
    off(width / 3, 2 * rise),
    quad(width / 2, 2 * rise),
    off((2 * width) / 3, 2 * rise),
    off(width, rise),
    quad(width, 0),
    on(width / 2, -50),
  ]

  it.each(['deleteSelectedNodes', 'deleteSelectedNodesKeepingShape'] as const)(
    '%s leaves as many handles in every master',
    (name) => {
      load([
        makeLayer('light', [bow(300, 100)]),
        makeLayer('medium', [bow(420, 30)]),
        // In one weight a part may shrink to nothing.
        makeLayer('bold', [bow(0, 0)]),
      ])
      store()[name]('A', ['p0:n3'])
      expect(pathOf('light', 0).nodes.length).toBeLessThan(8)
      expectAlike('medium', 'bold')
      expect(store().masterEdit!.layers).toHaveLength(2)
      store()[name]('A', ['p0:n6', 'p0:n7'])
      expectAlike('medium', 'bold')
      expect(undoSteps()).toBe(2)
    }
  )
})

describe('reconnecting', () => {
  const alike = (...ids: string[]) => {
    expectAlike(...ids)
    expect(store().masterEdit!.layers.map(({ id }) => id)).toEqual(ids)
    expect(undoSteps()).toBe(1)
  }

  it('splits one outline alike', () => {
    const long = (y: number, height: number) => [
      on(0, y),
      on(200, y),
      on(600, y),
      on(600, y + height),
      on(200, y + height),
      on(0, y + height),
    ]
    load([
      makeLayer('light', [long(0, 40)]),
      makeLayer('bold', [long(-30, 120)]),
    ])
    const selection = store().reconnectSelectedNodes('A', ['p0:n1', 'p0:n4'])
    expect(selection.length).toBeGreaterThan(0)
    expect(layerOf('light').paths).toHaveLength(2)
    alike('bold')
    // The same end of the stroke in both.
    expect(pointsOf('light', 0).every(([x]) => x! >= 190)).toBe(
      pointsOf('bold', 0).every(([x]) => x! >= 190)
    )
    useStore.temporal.getState().undo()
    expect(layerOf('bold').paths).toHaveLength(1)
  })

  it('joins two outlines alike', () => {
    const pair = (width: number) => [
      box(0, 0, width, 700),
      box(500, 0, 500 + width, 700),
    ]
    load([makeLayer('light', pair(40)), makeLayer('bold', pair(140))])
    store().reconnectSelectedNodes('A', ['p0:n1', 'p0:n2', 'p1:n0', 'p1:n3'])
    expect(layerOf('light').paths.map(({ id }) => id)).not.toContain('p0')
    alike('bold')
  })

  it('joins the ends of open paths alike', () => {
    const line = (y: number, height: number) => [on(0, y), on(300, y + height)]
    const makeLines = (gap: number) => (id: string) => {
      const layer = makeLayer(id, [line(0, 10), line(400 + gap, 90)])
      return {
        ...layer,
        paths: layer.paths.map((path) => ({ ...path, closed: false })),
      }
    }
    load([makeLines(0)('light'), makeLines(60)('bold')])
    store().reconnectSelectedNodes('A', ['p0:n1', 'p1:n0'])
    expect(layerOf('light').paths).toHaveLength(1)
    expect(pointsOf('bold', 0)).toEqual([
      [0, 0],
      [300, 10],
      [0, 460],
      [300, 550],
    ])
    alike('bold')
  })
})

describe('edits that stay in one master', () => {
  const addPoint = () =>
    store().insertPoint('A', 'p1', { segment: 0, curve: 0, t: 0.5 })

  it('leaves alone a master that was not alike', () => {
    load([
      makeLayer('light', LIGHT),
      makeLayer('medium', MEDIUM),
      makeLayer('bold', [BOLD[0]!, BOLD[1]!.slice(1)]),
    ])
    const { bold } = store().fontData!.glyphs.A!.layers!
    addPoint()
    expect(pathOf('medium', 1).nodes).toHaveLength(5)
    expect(layerOf('bold')).toBe(bold)
  })

  it('leaves alone a master whose contours are in another order', () => {
    const outlines = [box(0, 600, 900, 640), box(0, 0, 900, 40)]
    const heavy = [box(0, 570, 900, 690), box(0, -20, 900, 90)]
    load([
      makeLayer('light', outlines),
      makeLayer('medium', heavy),
      makeLayer('bold', heavy.toReversed()),
    ])
    const { bold } = store().fontData!.glyphs.A!.layers!
    store().deleteSelectedNodes('A', ['p0:n1'])
    expect(pathOf('medium', 0).nodes).toHaveLength(3)
    expect(layerOf('bold')).toBe(bold)
  })

  it('leaves alone a master with crossed dots or another start point', () => {
    const l = [
      on(0, 0),
      on(400, 0),
      on(400, 90),
      on(90, 90),
      on(90, 700),
      on(0, 700),
    ]
    const boldL = [
      on(200, 700),
      on(0, 700),
      on(0, 0),
      on(430, 0),
      on(430, 200),
      on(200, 200),
    ]
    load([
      makeLayer('light', [box(70, 0, 130, 60), box(70, 440, 130, 500), l]),
      makeLayer('bold', [
        box(30, 400, 170, 540),
        box(30, -40, 170, 100),
        boldL,
      ]),
    ])
    const { bold } = store().fontData!.glyphs.A!.layers!
    store().deleteSelectedNodes('A', ['p0:n0', 'p0:n1', 'p0:n2', 'p0:n3'])
    expect(layerOf('bold')).toBe(bold)
    expect(store().masterEdit!.missedIds).toEqual(['bold'])

    load([makeLayer('light', [l]), makeLayer('bold', [boldL])])
    store().deleteSelectedNodes('A', ['p0:n0'])
    expect(pathOf('light', 0).nodes).toHaveLength(5)
    expect(pathOf('bold', 0).nodes).toHaveLength(6)
  })

  it('edits only the open one when the switch is off', () => {
    setKeepsMastersAlike(false)
    addPoint()
    expect(pathOf('light', 1).nodes).toHaveLength(5)
    expect(pathOf('bold', 1).nodes).toHaveLength(4)
    const { nodes } = pathOf('light', 0)
    store().editCurves(['A'], 'extremes', { nodeIds: [], segment: null })
    expect(pathOf('light', 0).nodes.length).toBeGreaterThan(nodes.length)
    expect(pathOf('bold', 0).nodes).toHaveLength(4)
    expect(store().masterEdit).toBeNull()
  })

  it('cuts to the clipboard only what it can paste', () => {
    store().deleteSelectedNodes('A', ['p1:n2'], true)
    expect(pathOf('light', 1).nodes).toHaveLength(3)
    expect(pathOf('bold', 1).nodes).toHaveLength(4)
  })

  it('does not reach a master at another place of a discrete axis', () => {
    const italic = { name: 'Italic', tag: 'ital', label: '', values: [0, 1] }
    const location = (Weight: number, Italic: number) => ({
      location: { Weight, Italic },
    })
    load(
      [
        makeLayer('light', LIGHT),
        makeLayer('medium', MEDIUM),
        makeLayer('bold', BOLD),
      ],
      {
        axes: { axes: [WEIGHT, { ...italic, defaultValue: 0 }] },
        sources: {
          light: { id: 'light', name: '', ...location(100, 0) },
          medium: { id: 'medium', name: '', ...location(500, 1) },
          bold: { id: 'bold', name: '', ...location(900, 0) },
        },
      } as unknown as Partial<FontData>
    )
    addPoint()
    expect(pathOf('medium', 1).nodes).toHaveLength(4)
    expectAlike('bold')
  })

  it('makes no undo step when nothing changes', () => {
    const { fontData } = store()
    store().closePath('A', 'p0')
    store().setStartPoint('A', 'p1', 'n0')
    store().deleteSelectedNodes('A', ['p0:gone'])
    expect(
      store().insertPoint('A', 'none', { segment: 0, curve: 0, t: 0.5 })
    ).toBeNull()
    expect(store().fontData).toBe(fontData)
    expect(undoSteps()).toBe(0)
  })
})

describe('revertOtherMasters', () => {
  it('takes the last edit back elsewhere, so later ones stay local', () => {
    const { bold } = store().fontData!.glyphs.A!.layers!
    store().deleteSelectedNodes('A', ['p1:n2'])
    store().revertOtherMasters()
    expect(pathOf('light', 1).nodes).toHaveLength(3)
    expect(layerOf('bold').paths).toEqual(bold!.paths)
    expect(undoSteps()).toBe(2)
    store().deleteSelectedNodes('A', ['p1:n1'])
    expect(pathOf('bold', 1).nodes).toHaveLength(4)
  })

  it('takes back all edits it has seen, but none from before', () => {
    store().insertPoint('A', 'p1', { segment: 0, curve: 0, t: 0.5 })
    const { bold, medium } = store().fontData!.glyphs.A!.layers!
    store().forgetMasterEdit()
    store().deleteSelectedNodes('A', ['p1:n2'])
    store().updateNodePosition('A', 'p1', 'n0', { x: 410, y: 5 })
    store().deleteSelectedNodes('A', ['p1:n1'])
    store().reversePaths('A', ['p0'])
    store().revertOtherMasters()
    expect(layerOf('bold').paths).toEqual(bold!.paths)
    expect(layerOf('medium').paths).toEqual(medium!.paths)
    expect(pathOf('light', 1).nodes).toHaveLength(3)
  })

  it('stays in the master on the screen when undone', () => {
    showLayer('medium')
    store().deleteSelectedNodes('A', ['medium-1:n2'])
    store().revertOtherMasters()
    useStore.temporal.getState().undo()
    expect(store().activeMasterId).toBe('medium')
    expect(pathOf('bold', 1).nodes).toHaveLength(3)
  })

  it('touches no master that is on the screen by now', () => {
    store().deleteSelectedNodes('A', ['p1:n2'])
    showLayer('bold')
    const { layers } = store().fontData!.glyphs.A!
    store().revertOtherMasters()
    expect(store().fontData!.glyphs.A!.layers).toBe(layers)
  })
})

describe('repairMasters', () => {
  it('puts the masters right in one undo step', () => {
    load([
      makeLayer('light', LIGHT),
      makeLayer('bold', [BOLD[1]!, BOLD[0]!]),
      makeLayer('backup', BOLD, {
        type: 'backup',
        associatedMasterId: 'light',
      }),
    ])
    const { backup } = store().fontData!.glyphs.A!.layers!
    // Whichever master is open, the default one leads.
    showLayer('bold')
    expect(store().repairMasters('A')).toMatchObject({
      kind: 'align',
      changes: [{ layerId: 'bold', hasNewOrder: true }],
    })
    expectAlike('bold')
    expect(layerOf('backup')).toBe(backup)
    expect(undoSteps()).toBe(1)
    expect(store().repairMasters('A')).toBeNull()
    expect(undoSteps()).toBe(1)
  })

  it('copies what one master lacks', () => {
    load([makeLayer('light', LIGHT), makeLayer('bold', [BOLD[0]!])])
    expect(store().repairMasters('A')?.kind).toBe('copy')
    expect(pointsOf('bold', 1)).toEqual(pointsOf('light', 1))
    expectAlike('bold')
    addToBoth()
    expect(pathOf('bold', 1).nodes).toHaveLength(5)
  })
})

const addToBoth = () =>
  store().insertPoint('A', 'p1', { segment: 1, curve: 0, t: 0.5 })
