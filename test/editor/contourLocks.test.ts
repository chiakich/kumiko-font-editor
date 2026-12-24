// @vitest-environment happy-dom
import '@/lib/registerPaper'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeLayer,
  type FontData,
  type GlyphLayerData,
  type PathData,
} from '@/domain'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  getLockedPathIds,
  unlockAll,
} from '@/features/editor/locks/contourLocks'
import { findLockedContour } from '@/features/editor/locks/findLockedContour'
import {
  editOnlySelection,
  lockSelection,
  toggleIsolation,
  unlockShape,
} from '@/features/editor/locks/lockActions'
import { useContourLocking } from '@/features/editor/locks/useContourLocking'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { SceneController } from '@/features/editor/tools/SceneController'
import {
  editGlyphCorners,
  readGlyphCorners,
} from '@/lib/corners/editGlyphCorners'
import { editGlyphCurves } from '@/lib/curves/editGlyphCurves'
import { off, on, makePath, quad } from '@/lib/curves/testOutlines'
import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import { readStroke } from '@/lib/strokes/stroke'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

// paper.js draws nothing here, but wants a canvas when it is loaded.
vi.hoisted(() => {
  const context = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'getImageData' ? () => ({ data: [0] }) : () => undefined,
      set: () => true,
    }
  )
  HTMLCanvasElement.prototype.getContext = (() => context) as never
})

const makeBox = (
  id: string,
  [x0, y0, x1, y1]: number[],
  isHole = false
): PathData => {
  const nodes = [on(x0!, y0!), on(x1!, y0!), on(x1!, y1!), on(x0!, y1!)]
  return {
    ...makePath(isHole ? nodes.reverse() : nodes, true, id),
  }
}

// 氵 as one bar, and 口 with its counter.
const listPaths = (prefix: string, grow = 0) => [
  makeBox(`${prefix}left`, [100, 100, 200 + grow, 700]),
  makeBox(`${prefix}outer`, [400 - grow, 100, 900, 600]),
  makeBox(`${prefix}hole`, [500, 200, 800 - grow, 500], true),
]

const makeLayer = (id: string, paths: PathData[]): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

// Near enough to a path for boxes.
class BoxPath {
  xs: number[] = []
  ys: number[] = []
  add(x: number, y: number) {
    this.xs.push(x)
    this.ys.push(y)
  }
  moveTo = this.add
  lineTo = this.add
  bezierCurveTo = (...at: number[]) => this.add(at[4]!, at[5]!)
  quadraticCurveTo = (...at: number[]) => this.add(at[2]!, at[3]!)
  arc() {}
  closePath() {}
  has(x: number, y: number) {
    return (
      x > Math.min(...this.xs) &&
      x < Math.max(...this.xs) &&
      y > Math.min(...this.ys) &&
      y < Math.max(...this.ys)
    )
  }
}

const store = () => useStore.getState()
const glyphA = () => store().fontData!.glyphs['A']!
const paths = () => activeLayer(glyphA()).paths
const locked = () => [...getLockedPathIds(glyphA())]
const selectedPaths = () => [
  ...new Set(store().selectedNodeIds.map((key) => key.split(':')[0])),
]
const selectPaths = (...ids: string[]) =>
  store().setSelectedNodeIds(
    paths()
      .filter(({ id }) => ids.includes(id))
      .flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
  )
const place = (id: string, index: number) => {
  const { x, y } = paths().find((path) => path.id === id)!.nodes[index]!
  return [x, y]
}
const steps = () => useStore.temporal.getState().pastStates.length
let cleanUps: Array<() => void> = []

const setUp = (toolId: ToolId = 'pointer') => {
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    style: {},
  })
  const model = { canEdit: true } as unknown as SceneModel
  const controller = new SceneController({
    canvasController: {
      canvas,
      context: {
        save: () => undefined,
        restore: () => undefined,
        isPointInPath: (path: BoxPath, x: number, y: number) => path.has(x, y),
        isPointInStroke: () => false,
      },
      canvasPoint: (point: { x: number; y: number }) => point,
      localPoint: ({ x, y, pageX, pageY }: Record<string, number>) => ({
        x: x ?? pageX,
        y: y ?? pageY,
      }),
      magnification: 1,
      requestUpdate: () => undefined,
    } as unknown as CanvasController,
    model,
    onSelectionChange: (selection) =>
      store().setSelectedNodeIds(
        parsePointSelection(selection).flatMap((index) => {
          const ref = model.glyph?.pointRefs?.[index]
          return ref ? [`${ref.pathId}:${ref.nodeId}`] : []
        })
      ),
    onCommitNodePositions: (id, updates) =>
      store().updateNodePositions(id, updates),
  })
  controller.setActiveTool(toolId)
  const sync = () => {
    model.glyph = buildPositionedGlyphs({
      activeToolId: toolId,
      editLocation: {},
      editorActiveGlyphIndex: 0,
      editorGlyphIds: ['A'],
      fontData: store().fontData,
      selectedLayerId: null,
      layerGeometryCache: new Map(),
    })[0]!
    const selected = new Set(store().selectedNodeIds)
    model.selection = new Set(
      model.glyph.pointRefs!.flatMap(({ pathId, nodeId }, index) =>
        selected.has(`${pathId}:${nodeId}`) ? [`point/${index}`] : []
      )
    )
    controller.selection = model.selection
  }
  sync()
  const { result, unmount } = renderHook(() =>
    useContourLocking({
      glyph: useStore((state) => state.fontData?.glyphs['A'] ?? null),
      toolId,
      canEdit: true,
      sceneControllerRef: { current: controller },
    })
  )
  cleanUps.push(useStore.subscribe(sync), unmount, () => controller.destroy())

  const send = async (type: string, x: number, y: number) =>
    act(async () => {
      canvas.dispatchEvent(
        Object.assign(new Event(type, { cancelable: true }), {
          button: 0,
          clientX: x,
          clientY: y,
          isPrimary: true,
          pageX: x,
          pageY: y,
          pointerId: 1,
          pointerType: 'mouse',
        })
      )
      await new Promise((resolve) => setTimeout(resolve))
    })
  const drag = async (...points: Array<[number, number]>) => {
    await send('pointerdown', ...points[0]!)
    for (const point of points.slice(1)) await send('pointermove', ...point)
    await send('pointerup', ...points.at(-1)!)
  }
  return {
    model,
    controller,
    drag,
    click: (x: number, y: number) => drag([x, y]),
    pressL: (init = {}) => {
      let isUsed = false
      act(() => {
        isUsed = result.current.handleLockKey(
          new KeyboardEvent('keydown', { key: 'l', ...init })
        )
      })
      return isUsed
    },
  }
}

const load = (
  light: PathData[] = listPaths(''),
  bold: PathData[] = listPaths('b-', 20)
) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layerOrder: ['light', 'bold'],
        layers: {
          light: makeLayer('light', light),
          bold: makeLayer('bold', bold),
        },
      },
    },
  } as unknown as FontData)
  store().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
}

const isolateRight = () =>
  act(() => {
    selectPaths('outer')
    editOnlySelection('A')
  })

beforeEach(() => {
  vi.stubGlobal('Path2D', BoxPath)
  useStrokeState.setState({ drawing: null, activePoint: null })
  load()
})
afterEach(() => {
  cleanUps.forEach((cleanUp) => cleanUp())
  cleanUps = []
  store().closeProjectState()
  vi.unstubAllGlobals()
})

describe('locking', () => {
  it('keeps an outline and its counter together and the selection as it is', () => {
    selectPaths('outer')
    const selected = store().selectedNodeIds
    editOnlySelection('A')
    expect(locked()).toEqual(['left'])
    expect(store().selectedNodeIds).toBe(selected)
  })

  it('goes there and back with one key', () => {
    const { pressL } = setUp()
    act(() => selectPaths('left'))
    expect(pressL()).toBe(true)
    expect(locked()).toEqual(['outer', 'hole'])
    pressL()
    expect(locked()).toEqual([])
    pressL()
    act(() => store().setSelectedNodeIds([]))
    pressL()
    expect(locked()).toEqual([])
  })

  it('does not unlock with L what was locked with Shift', () => {
    const { pressL } = setUp()
    act(() => selectPaths('left'))
    pressL({ shiftKey: true, key: 'L' })
    act(() => selectPaths('outer', 'hole'))
    pressL()
    expect(locked()).toEqual(['left'])
    act(() => store().setSelectedNodeIds([]))
    pressL()
    expect(locked()).toEqual([])
  })

  it('locks more and more with Shift, and lets go of what was selected', () => {
    const { pressL } = setUp()
    act(() => selectPaths('hole'))
    pressL({ shiftKey: true, key: 'L' })
    expect(locked()).toEqual(['outer', 'hole'])
    expect(store().selectedNodeIds).toEqual([])
    act(() => selectPaths('left'))
    pressL({ shiftKey: true, key: 'L' })
    expect(locked()).toHaveLength(3)
    act(() => unlockShape('A', 'hole'))
    expect(locked()).toEqual(['left'])
  })

  it('does nothing without a selection', () => {
    lockSelection('A')
    toggleIsolation('A')
    expect(locked()).toEqual([])
  })

  it('is no step to undo and changes nothing that is saved', () => {
    const before = store().fontData
    isolateRight()
    unlockAll('A')
    expect(steps()).toBe(0)
    expect(store().fontData).toBe(before)
    expect(store().dirtyGlyphIds).toEqual([])
  })

  it('ends when a project is loaded, which can use the ids again', () => {
    isolateRight()
    load()
    expect(locked()).toEqual([])
  })

  it('does not pass to other contours when a backup becomes the master', () => {
    const count = (list: PathData[]) =>
      list.map((path, index) => ({ ...path, id: `p${index}` }))
    const reordered = count(listPaths('').reverse())
    load(count(listPaths('')))
    store().createBackupLayer('A')
    const backupId = Object.values(glyphA().layers!).find(
      ({ type }) => type === 'backup'
    )!.id
    useStore.setState((state) => {
      state.fontData!.glyphs['A']!.layers![backupId]!.paths = reordered
    })
    act(() => {
      selectPaths('p1')
      editOnlySelection('A')
    })
    expect(locked()).toEqual(['p0'])

    store().promoteBackupToMaster('A', backupId)
    expect(glyphA().activeLayerId).toBe('light')
    expect(paths()[0]!.nodes[0]!.x).toBe(reordered[0]!.nodes[0]!.x)
    expect(locked()).toEqual([])
    useStore.temporal.getState().undo()
    expect(locked()).toEqual(['p0'])

    useStore.temporal.getState().redo()
    selectPaths(paths()[0]!.id)
    lockSelection('A')
    expect(locked()).toHaveLength(2)
    useStore.temporal.getState().undo()
    // The only one that is the same contour in both.
    expect(locked()).toEqual(['p1'])
  })

  it('stays on contours that a backup shares with its master', () => {
    const drawn = makeBox('path_k3x9q2ab', [0, 0, 50, 50])
    const numbered = listPaths('').map((path, at) => ({
      ...path,
      id: `p${at}`,
    }))
    load([...numbered, drawn], [])
    store().createBackupLayer('A')
    const { id: backupId } = Object.values(glyphA().layers!).find(
      ({ type }) => type === 'backup'
    )!
    act(() => {
      selectPaths('p0', drawn.id)
      lockSelection('A')
    })
    const moved = drawn.nodes.map((node) => ({ ...node, x: node.x + 300 }))
    useStore.setState((state) => {
      const backup = state.fontData!.glyphs['A']!.layers![backupId]!
      backup.paths = [numbered[0]!, { ...drawn, nodes: moved }]
    })
    store().promoteBackupToMaster('A', backupId)
    expect(paths()).toHaveLength(2)
    expect(locked()).toEqual(['p0', drawn.id])
  })

  it('leaves new contours free, and what undo brings back locked', () => {
    isolateRight()
    store().createPath('A', makeBox('new', [0, 0, 50, 50]))
    expect(locked()).toEqual(['left'])
    const { nodes } = paths()[0]!
    store().deleteSelectedNodes(
      'A',
      nodes.map(({ id }) => `left:${id}`)
    )
    expect(locked()).toEqual([])
    useStore.temporal.getState().undo()
    expect(locked()).toEqual(['left'])
  })
})

describe('masters', () => {
  it('locks the same contours in masters that go together', () => {
    isolateRight()
    store().setSelectedLayerId('bold')
    expect(locked()).toEqual(['b-left'])
    unlockAll('A')
    store().setSelectedLayerId('light')
    expect(locked()).toEqual([])
  })

  it('guesses nothing in a master that is drawn otherwise', () => {
    load(undefined, listPaths('b-').slice(0, 2))
    isolateRight()
    store().setSelectedLayerId('bold')
    expect(locked()).toEqual([])
    selectPaths('b-left')
    editOnlySelection('A')
    expect(locked()).toEqual(['b-outer'])
    store().setSelectedLayerId('light')
    expect(locked()).toEqual(['left'])
  })

  it('does not go by the number where the order is another one', () => {
    const [left, outer, hole] = listPaths('b-', 20)
    load(undefined, [outer!, left!, hole!])
    isolateRight()
    store().setSelectedLayerId('bold')
    expect(locked()).toEqual([])
  })
})

describe('the pointer', () => {
  it('neither selects nor drags a locked contour', async () => {
    const { click, drag } = setUp()
    isolateRight()
    act(() => store().setSelectedNodeIds([]))
    await click(100, 700)
    await click(200, 400)
    await click(150, 400)
    expect(store().selectedNodeIds).toEqual([])
    await drag([100, 700], [120, 720], [140, 760])
    await drag([150, 400], [160, 420], [180, 460])
    expect(place('left', 3)).toEqual([100, 700])
    expect(steps()).toBe(0)
  })

  it('reaches an open contour below a locked one', async () => {
    const below = makeBox('below', [100, 100, 600, 600])
    load([below, makeBox('above', [100, 50, 500, 650])], [])
    const { click, controller } = setUp()
    act(() => {
      selectPaths('above')
      lockSelection('A')
    })
    expect(
      controller.hitTestAtPoint({ x: 300, y: 300 }, 5, new Set())
    ).toMatchObject({ type: 'contour-interior', contourIndex: 0 })
    await click(100, 600)
    expect(store().selectedNodeIds).toEqual([`below:${below.nodes[3]!.id}`])
  })

  it('leaves locked contours out of a marquee', async () => {
    const { drag } = setUp()
    isolateRight()
    await drag([20, 20], [500, 500], [980, 780])
    expect(selectedPaths()).toEqual(['outer', 'hole'])
  })

  it('leaves them out of what other parts select', () => {
    setUp()
    isolateRight()
    act(() => selectPaths('left', 'outer', 'hole'))
    expect(selectedPaths()).toEqual(['outer', 'hole'])
    act(() =>
      store().setSelectedSegment({
        pathId: 'left',
        startNodeId: 'n0',
        endNodeId: 'n1',
        type: 'line',
      })
    )
    expect(store().selectedSegment).toBeNull()
  })

  it('still lines points up with a locked contour', async () => {
    const { drag } = setUp()
    isolateRight()
    act(() => store().setSelectedNodeIds([]))
    await drag([400, 600], [400, 650], [400, 697])
    expect(place('outer', 3)).toEqual([400, 700])
  })

  it('finds the locked contour under a click of the menu', () => {
    const { controller } = setUp()
    isolateRight()
    expect(findLockedContour(controller, { pageX: 150, pageY: 300 })).toBe(
      'left'
    )
    expect(findLockedContour(controller, { pageX: 650, pageY: 150 })).toBeNull()
  })

  it('ignores the key while something is dragged', async () => {
    const { controller, pressL } = setUp()
    act(() => selectPaths('outer'))
    vi.spyOn(controller, 'isDragging', 'get').mockReturnValue(true)
    expect(pressL()).toBe(true)
    expect(locked()).toEqual([])
  })
})

describe('other tools', () => {
  it('cuts only what is not locked', async () => {
    const { drag } = setUp('knife')
    isolateRight()
    const before = paths()[0]
    await drag([20, 350], [500, 350], [980, 350])
    expect(paths()[0]).toBe(before)
    expect(paths().length).toBeGreaterThan(3)
    expect(locked()).toEqual(['left'])
  })

  it('adds no point to a locked contour with the pen', async () => {
    const { click } = setUp('pen')
    isolateRight()
    act(() => store().setSelectedNodeIds([]))
    const before = paths()[0]
    await click(200, 400)
    expect(paths()[0]).toBe(before)
  })

  it('leaves a locked stroke alone but lines up with it', async () => {
    const LEVEL = {
      line: [
        { kind: 'oncurve' as const, x: 100, y: 800 },
        { kind: 'oncurve' as const, x: 500, y: 800 },
      ],
      weight: { x: 60, y: 60 },
      cut: 'square' as const,
      startWeight: 100,
      endWeight: 100,
    }
    const strokeId = store().addStroke('A', LEVEL)!
    const { click, drag } = setUp()
    act(() => {
      selectPaths('outer')
      editOnlySelection('A')
      store().setSelectedNodeIds([])
    })
    expect(locked()).toEqual(['left', strokeId])
    await click(300, 810)
    expect(store().selectedNodeIds).toEqual([])

    const line = [
      { ...LEVEL.line[0]!, x: 600, y: 740 },
      { ...LEVEL.line[1]!, x: 900, y: 740 },
    ]
    act(() => void store().addStroke('A', { ...LEVEL, line }))
    await drag([900, 740], [900, 770], [900, 797])
    expect(readStroke(paths().at(-1)!)!.line[1]).toMatchObject({
      x: 900,
      y: 800,
    })
  })
})

describe('tools for the whole glyph', () => {
  const DENTED = makePath(
    [
      on(0, 0),
      on(300, 0),
      quad(300, 300),
      off(150, 500),
      quad(0, 300),
      on(0, 150),
    ],
    true,
    'one'
  )
  const both = [DENTED, { ...DENTED, id: 'two' }]
  const lockedPathIds = new Set(['one'])
  const nothing = { nodeIds: [], segment: null, lockedPathIds }

  it('leave locked contours as they are', () => {
    load(both, [])
    const layer = activeLayer(glyphA())
    for (const command of ['extremes', 'clean'] as const) {
      const edit = editGlyphCurves(glyphA(), layer, command, nothing)
      expect(edit!.paths['light']![0]).toBe(layer.paths[0])
      expect(edit!.paths['light']![1]).not.toBe(layer.paths[1])
    }
    const corners = readGlyphCorners(glyphA(), layer, nothing, 60)
    expect(corners.isSelection).toBe(false)
    const edit = editGlyphCorners(corners, {
      radiiOf: () => ({ outer: 20, inner: 20 }),
      includesInner: true,
      fallbackKind: 'quadratic',
    })
    expect(edit.paths!['light']![0]).toBe(layer.paths[0])
    expect(edit.paths!['light']![1]).not.toBe(layer.paths[1])
  })
})
