import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphLayerData, PathData } from '@/domain'
import { addImpliedPoints } from '@/domain/impliedPoints'
import { KnifeTool } from '@/features/editor/tools/KnifeTool'
import { PenTool } from '@/features/editor/tools/PenTool'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { packPaths } from '@/font/packPaths'
import {
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'
import type { PathHitInfo } from '@/sceneView/SceneView'
import { useStore } from '@/store'

const makeArch = (width: number, height: number, id: string) =>
  makePath(
    [
      on(0, 0),
      off(0, height / 2),
      off(width / 2, height),
      off(width, height / 2),
      quad(width, 0),
      on(width / 2, -50),
    ],
    true,
    id
  )
const LIGHT = makeArch(400, 400, 'p')
const BOLD = makeArch(500, 460, 'q')

const makeLayer = (id: string, path: PathData) => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [path],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 500, lsb: 0, rsb: 0 },
})
const layerOf = (id: string): GlyphLayerData =>
  useStore.getState().fontData!.glyphs.A!.layers![id]!
const undoSteps = () => useStore.temporal.getState().pastStates.length

const makeTool = <T>(
  Tool: new (canvas: never, controller: never, model: never) => T
) =>
  new Tool(
    {} as never,
    {} as never,
    {
      glyph: {
        glyphId: 'A',
        pointRefs: LIGHT.nodes.map(({ id }) => ({ pathId: 'p', nodeId: id })),
      },
    } as never
  )

beforeEach(() => {
  useStore.getState().loadProjectState('project-a', 'Project A', {
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layerOrder: ['light', 'bold'],
        layers: {
          light: makeLayer('light', LIGHT),
          bold: makeLayer('bold', BOLD),
        },
      },
    },
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: '',
          minValue: 100,
          defaultValue: 100,
          maxValue: 900,
        },
      ],
    },
    sources: {
      light: { id: 'light', name: '', location: { Weight: 100 } },
      bold: { id: 'bold', name: '', location: { Weight: 900 } },
    },
  } as unknown as FontData)
  useStore.temporal.getState().clear()
})
afterEach(() => useStore.getState().closeProjectState())

it('cuts segments of many handles alike, in one undo step', () => {
  const knife = makeTool(KnifeTool) as unknown as {
    findIntersections: (id: string, a: object, b: object) => object[]
    applyCuts: (id: string, cuts: object[]) => void
  }
  knife.applyCuts(
    'A',
    knife.findIntersections('A', { x: -9, y: 200 }, { x: 600, y: 200 })
  )
  expect(layerOf('light').paths).toHaveLength(2)
  expect(haveCompatiblePaths(layerOf('light'), layerOf('bold'))).toBe(true)
  const heights = layerOf('bold').paths.flatMap(({ nodes }) =>
    nodes.map(({ y }) => y)
  )
  expect([Math.min(...heights), Math.max(...heights)]).toEqual([-50, 460])
  expect(undoSteps()).toBe(1)
})

it.each([0, 1, 2])('adds a point on part %i of a segment alike', (index) => {
  const pen = makeTool(PenTool) as unknown as {
    insertPointOnSegment: (id: string, hit: PathHitInfo) => unknown
  }
  const segment = [...packPaths([LIGHT]).iterContourSegments(0)][index]!
  const [start, handle, end] = segment.points as { x: number; y: number }[]
  pen.insertPointOnSegment('A', {
    segment,
    x: (start!.x + 2 * handle!.x + end!.x) / 4,
    y: (start!.y + 2 * handle!.y + end!.y) / 4,
  } as unknown as PathHitInfo)
  const [after] = layerOf('bold').paths
  expect(after!.nodes.length).toBeGreaterThan(BOLD.nodes.length)
  expect(haveCompatiblePaths(layerOf('light'), layerOf('bold'))).toBe(true)
  expect(
    measureChange(addImpliedPoints(BOLD), addImpliedPoints(after!))
  ).toBeLessThan(1.5)
})
