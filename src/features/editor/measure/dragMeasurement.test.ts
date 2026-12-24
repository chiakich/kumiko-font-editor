import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PathData } from '@/domain'
import { createDragReader } from '@/features/editor/measure/dragMeasurement'
import { packPaths } from '@/font/packPaths'
import { VarPackedPath } from '@/font/VarPackedPath'
import { readInk } from '@/lib/measure/ink'
import { measureFromSide } from '@/lib/measure/measureInk'
import type { PositionedGlyph } from '@/sceneView'

const box = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number
): PathData => ({
  id,
  closed: true,
  nodes: [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ].map(([nodeX, nodeY], index) => ({
    id: `${id}${index}`,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
    x: nodeX!,
    y: nodeY!,
  })),
})

const paths = [
  box('level', 100, 300, 600, 60),
  box('upright', 150, 0, 80, 700),
  box('other', 100, 500, 600, 50),
]
const components = [packPaths([box('part', 600, 100, 70, 500)])]

const shift = (
  moved: Record<string, number[]>,
  x: number,
  y: number
): PositionedGlyph =>
  ({
    glyph: {
      path: packPaths(
        paths.map((path) => ({
          ...path,
          nodes: path.nodes.map((node, index) =>
            moved[path.id]?.includes(index)
              ? { ...node, x: node.x + x, y: node.y + y }
              : node
          ),
        }))
      ),
    },
  }) as unknown as PositionedGlyph

const FRAMES = Array.from({ length: 30 }, (_, index) => index + 1)

afterEach(() => vi.restoreAllMocks())

describe('a drag', () => {
  it('tells the same as measuring the whole character in every frame', () => {
    const { read } = createDragReader()
    // Another contour moves along as a whole.
    const moved = { level: [2, 3], other: [0, 1, 2, 3] }
    for (const step of FRAMES) {
      const shown = shift(moved, step, step)
      const found = read(shown, paths, () => components)!
      const ink = readInk([shown.glyph.path, ...components])
      expect(found.ink).toEqual(ink)
      expect(found.stroke.size).toBe(60 + step)
      expect(found.stroke).toEqual(
        measureFromSide(
          ink,
          { x: 700 + step, y: 360 + step },
          { x: 100 + step, y: 360 + step }
        )
      )
    }
  })

  it('takes only what moves anew', () => {
    const { read } = createDragReader()
    read(shift({ level: [2, 3] }, 0, 1), paths, () => components)
    const segments = vi.spyOn(VarPackedPath.prototype, 'iterContourSegments')
    const shown = shift({ level: [2, 3] }, 0, 2)
    segments.mockClear()
    expect(read(shown, paths, () => components)).not.toBeNull()
    expect(new Set(segments.mock.calls.flat())).toEqual(new Set([0]))
  })

  it('sees a component that has changed meanwhile', () => {
    const { read } = createDragReader()
    const shown = shift({ level: [2, 3] }, 0, 5)
    read(shown, paths, () => components)
    expect(read(shown, paths, () => [])!.ink).toEqual(
      readInk([shown.glyph.path])
    )
  })

  it('measures nothing while whole contours move', () => {
    const readComponents = vi.fn(() => components)
    const { read } = createDragReader()
    const whole = { level: [0, 1, 2, 3], other: [0, 1, 2, 3] }
    const frames = FRAMES.map((step) => shift(whole, step, -step))
    const segments = vi.spyOn(VarPackedPath.prototype, 'iterContourSegments')
    for (const shown of frames) {
      expect(read(shown, paths, readComponents)).toBeNull()
    }
    expect(segments).not.toHaveBeenCalled()
    expect(readComponents).not.toHaveBeenCalled()
  })
})
