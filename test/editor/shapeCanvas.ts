// The pointer tool on a glyph of the store, without a browser.
import { vi } from 'vitest'
import {
  activeLayer,
  type FontData,
  type GlyphLayerData,
  type PathData,
} from '@/domain'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import {
  getLockedPathIds,
  setLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import { SceneController } from '@/features/editor/tools/SceneController'
import { makePath, on } from '@/lib/curves/testOutlines'
import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'
import { useContourLocks } from '@/store/contourLocks'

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

export const makeBox = (
  id: string,
  [x0, y0, x1, y1]: [number, number, number, number],
  isHole = false
): PathData => {
  const nodes = [on(x0, y0), on(x1, y0), on(x1, y1), on(x0, y1)]
  return makePath(isHole ? nodes.reverse() : nodes, true, id)
}

export const makeMaster = (
  id: string,
  paths: PathData[],
  layer: Partial<GlyphLayerData> = {}
): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
  ...layer,
})

// Without it no master would have to go with another.
export const WEIGHTS: Partial<FontData> = {
  axes: {
    axes: [
      {
        name: 'Weight',
        tag: 'wght',
        label: 'Weight',
        minValue: 100,
        defaultValue: 100,
        maxValue: 900,
      },
    ],
    mappings: [],
    elidedFallbackName: '',
  } as unknown as FontData['axes'],
  sources: {
    light: { id: 'light', name: 'light', location: { Weight: 100 } },
    bold: { id: 'bold', name: 'bold', location: { Weight: 900 } },
  } as unknown as FontData['sources'],
}

export const store = () => useStore.getState()
export const glyphA = () => store().fontData!.glyphs['A']!
export const pathsOf = (layerId?: string) =>
  (layerId ? glyphA().layers![layerId]! : activeLayer(glyphA())).paths
export const findPath = (id: string) =>
  pathsOf().find((path) => path.id === id)!
export const pointsOf = ({ nodes }: PathData) =>
  nodes.map(({ x, y }): [number, number] => [x, y])
export const steps = () => useStore.temporal.getState().pastStates.length
export const undo = () => useStore.temporal.getState().undo()
export const selectedPaths = () => [
  ...new Set(store().selectedNodeIds.map((key) => key.split(':')[0]!)),
]
export const selectPaths = (...ids: string[]) =>
  store().setSelectedNodeIds(
    pathsOf()
      .filter(({ id }) => ids.includes(id))
      .flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
  )
export const lockPaths = (...ids: string[]) =>
  setLockedPathIds(glyphA(), new Set(ids))

export const loadGlyph = (
  masters: GlyphLayerData[],
  font: Partial<FontData> = {}
) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: masters[0]!.id,
        layerOrder: masters.map(({ id }) => id),
        layers: Object.fromEntries(masters.map((layer) => [layer.id, layer])),
      },
    },
    ...font,
  } as unknown as FontData)
  store().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
}

interface Press {
  id?: number
  type?: 'mouse' | 'touch'
  alt?: boolean
  ctrl?: boolean
  meta?: boolean
  shift?: boolean
}

export const openCanvas = (magnification = 1) => {
  vi.stubGlobal('Path2D', BoxPath)
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    style: {} as Record<string, string>,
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
      canvasWidth: 1000 * magnification,
      canvasHeight: 1000 * magnification,
      canvasPoint: ({ x, y }: { x: number; y: number }) => ({
        x: x * magnification,
        y: (1000 - y) * magnification,
      }),
      localPoint: ({ x, y, pageX, pageY }: Record<string, number>) => ({
        x: x ?? pageX,
        y: y ?? pageY,
      }),
      magnification,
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
  const layerGeometryCache = new Map()
  const sync = () => {
    model.glyph = buildPositionedGlyphs({
      activeToolId: 'pointer',
      editLocation: {},
      editorActiveGlyphIndex: 0,
      editorGlyphIds: ['A'],
      fontData: store().fontData,
      selectedLayerId: null,
      layerGeometryCache,
    })[0]!
    model.lockedPathIds = getLockedPathIds(glyphA())
    const selected = new Set(store().selectedNodeIds)
    model.selection = new Set(
      model.glyph.pointRefs!.flatMap(({ pathId, nodeId }, index) =>
        selected.has(`${pathId}:${nodeId}`) ? [`point/${index}`] : []
      )
    )
    controller.selection = model.selection
  }
  sync()
  const unsubscribers = [
    useStore.subscribe(sync),
    useContourLocks.subscribe(sync),
  ]

  const settle = () => new Promise((resolve) => setTimeout(resolve))
  let pressId = 0
  const send = async (
    event: string,
    [x, y]: [number, number],
    { id = 1, type = 'mouse', alt, ctrl, meta, shift }: Press = {}
  ) => {
    canvas.dispatchEvent(
      Object.assign(new Event(event, { cancelable: true }), {
        altKey: alt ?? false,
        button: 0,
        clientX: x,
        clientY: y,
        ctrlKey: ctrl ?? false,
        isPrimary: true,
        metaKey: meta ?? false,
        pageX: x,
        pageY: y,
        pointerId: id,
        pointerType: type,
        shiftKey: shift ?? false,
      })
    )
    await settle()
  }
  const drag = async (points: Array<[number, number]>, press: Press = {}) => {
    pressId += 1
    const own = { ...press, id: pressId }
    await send('pointerdown', points[0]!, own)
    for (const point of points.slice(1)) await send('pointermove', point, own)
    await send('pointerup', points.at(-1)!, own)
  }
  return {
    canvas,
    controller,
    model,
    send,
    drag,
    click: (x: number, y: number, press?: Press) => drag([[x, y]], press),
    cursorAt: async (x: number, y: number, press?: Press) => {
      await send('pointermove', [x, y], { ...press, id: 99 })
      return canvas.style.cursor
    },
    key: async (type: 'keydown' | 'keyup', init: KeyboardEventInit) => {
      window.dispatchEvent(new KeyboardEvent(type, init))
      await settle()
    },
    close: () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe())
      controller.destroy()
      vi.unstubAllGlobals()
    },
  }
}
