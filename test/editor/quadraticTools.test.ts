import { afterEach, beforeEach, expect, it } from 'vitest'
import { addImpliedPoints } from '@/domain/impliedPoints'
import type { GlyphData, PathData } from '@/domain'
import { KnifeTool } from '@/features/editor/tools/KnifeTool'
import { PenTool } from '@/features/editor/tools/PenTool'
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

const ARCH = makePath(
  [
    on(0, 0),
    off(0, 200),
    off(200, 400),
    off(400, 200),
    quad(400, 0),
    on(200, -50),
  ],
  true,
  'p'
)
const paths = () =>
  useStore.getState().fontData!.glyphs.A!.layers!.L!.paths as PathData[]

const makeTool = <T>(
  Tool: new (canvas: never, controller: never, model: never) => T
) =>
  new Tool(
    {} as never,
    {} as never,
    {
      glyph: {
        glyphId: 'A',
        pointRefs: ARCH.nodes.map(({ id }) => ({ pathId: 'p', nodeId: id })),
      },
    } as never
  )

beforeEach(() => {
  useStore.getState().loadProjectState('project-a', 'Project A', {
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        layerOrder: ['L'],
        layers: {
          L: {
            id: 'L',
            name: 'L',
            type: 'master',
            associatedMasterId: 'L',
            paths: [ARCH],
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 400, lsb: 0, rsb: 0 },
          },
        },
      } as GlyphData,
    },
  })
})
afterEach(() => useStore.getState().closeProjectState())

it('cuts quadratic segments of many handles without cubic ones', () => {
  const knife = makeTool(KnifeTool) as unknown as {
    findIntersections: (id: string, a: object, b: object) => { point: object }[]
    applyCuts: (id: string, cuts: object[]) => void
  }
  const cuts = knife.findIntersections(
    'A',
    { x: -9, y: 200 },
    { x: 500, y: 200 }
  )
  expect(cuts).toHaveLength(2)
  knife.applyCuts('A', cuts)
  const pieces = paths()
  expect(pieces).toHaveLength(2)
  for (const { nodes } of pieces) {
    expect(new Set(nodes.map(({ id }) => id)).size).toBe(nodes.length)
    expect(
      nodes.some(
        (node) => node.kind === 'oncurve' && node.segmentType === 'cubic'
      )
    ).toBe(false)
  }
  const [upper, lower] = pieces
    .toSorted((a, b) => b.nodes[0]!.y - a.nodes[0]!.y)
    .map(({ nodes }) => nodes.map(({ y }) => y))
  expect(Math.max(...upper!, ...lower!)).toBe(400)
})

it.each([0, 1, 2])('adds a point on part %i of such a segment', (index) => {
  const pen = makeTool(PenTool) as unknown as {
    insertPointOnSegment: (id: string, hit: PathHitInfo) => unknown
  }
  const segment = [...packPaths([ARCH]).iterContourSegments(0)][index]!
  expect(segment.type).toBe('quad')
  const [start, handle, end] = segment.points as { x: number; y: number }[]
  pen.insertPointOnSegment('A', {
    segment,
    x: (start!.x + 2 * handle!.x + end!.x) / 4,
    y: (start!.y + 2 * handle!.y + end!.y) / 4,
  } as unknown as PathHitInfo)
  const [after] = paths()
  expect(after!.nodes.length).toBeGreaterThan(ARCH.nodes.length)
  expect(
    measureChange(addImpliedPoints(ARCH), addImpliedPoints(after!))
  ).toBeLessThan(1)
})
