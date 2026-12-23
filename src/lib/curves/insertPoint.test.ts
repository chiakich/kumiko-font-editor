import { describe, expect, it } from 'vitest'
import { reverseNodes } from '@/domain/glyphGeometry'
import {
  findCurvePlace,
  insertPoint,
  lineToCurve,
} from '@/lib/curves/insertPoint'
import {
  curve,
  listPoints,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'

const ids = (path: ReturnType<typeof makePath>, ...indices: number[]) =>
  indices.map((index) => path.nodes[index]!.id)

describe('insertPoint', () => {
  const square = makePath([on(0, 0), on(100, 0), on(100, 100), on(0, 100)])

  it('adds a corner on a line, also on the one that closes the path', () => {
    const inner = insertPoint(
      square,
      findCurvePlace(square, ids(square, 0, 1), 0.25)!
    )!
    expect(listPoints(inner.path)[1]).toEqual([25, 0])
    expect(inner.path.nodes[1]).toMatchObject({ smooth: false })
    const closing = insertPoint(
      square,
      findCurvePlace(square, ids(square, 3, 0), 0.25)!
    )!
    expect(listPoints(closing.path)[4]).toEqual([0, 75])
    expect(closing.path.nodes[0]).toEqual(square.nodes[0])
  })

  it('keeps the shape of a curve and the type of its ends', () => {
    const path = makePath([on(0, 0), off(0, 200), off(300, 200), curve(300, 0)])
    const { path: result, nodeId } = insertPoint(
      path,
      findCurvePlace(path, ids(path, 0, 1, 2, 3), 0.4)!
    )!
    expect(result.nodes).toHaveLength(7)
    expect(result.nodes[3]).toMatchObject({ id: nodeId, smooth: true })
    expect(result.nodes[0]!).not.toMatchObject({ smooth: true })
    expect(measureChange(path, result)).toBeLessThan(1.5)
  })

  it('keeps the shape of a TrueType curve with points left out', () => {
    const path = makePath([
      on(0, 0),
      off(0, 100),
      off(100, 200),
      off(200, 200),
      quad(300, 100),
    ])
    // The scene names the piece in the middle by the handles around it.
    const { path: result, nodeId } = insertPoint(
      path,
      findCurvePlace(path, ids(path, 1, 2, 3), 0.5)!
    )!
    expect(measureChange(path, result)).toBeLessThan(1.5)
    expect(result.nodes.find(({ id }) => id === nodeId)).toMatchObject({
      x: 100,
      y: 188,
    })
  })

  it('pulls a line into a curve', () => {
    const place = findCurvePlace(square, ids(square, 0, 1), 0.5)!
    const pulled = insertPoint(square, place, { x: 0, y: -30 })!
    expect(listPoints(pulled.path).slice(0, 7)).toEqual([
      [0, 0],
      [17, -10],
      [50, 0],
      [50, -30],
      [50, -60],
      [83, -10],
      [100, 0],
    ])
    const straight = insertPoint(square, place, { x: 0, y: 0 })!
    expect(straight.path.nodes).toHaveLength(pulled.path.nodes.length)
    expect(measureChange(square, straight.path)).toBeLessThan(0.6)
  })

  it('makes a curve of the line that closes the path', () => {
    const { path, handleIds } = lineToCurve(
      square,
      square.nodes[3]!.id,
      square.nodes[0]!.id
    )!
    expect(listPoints(path).slice(4)).toEqual([
      [0, 67],
      [0, 33],
    ])
    expect(path.nodes.slice(4).map(({ id }) => id)).toEqual(handleIds)
    expect(path.nodes[0]).toMatchObject({ segmentType: 'cubic' })
  })
})

it('names the segments anew when points are reversed', () => {
  const types = (closed: boolean) =>
    reverseNodes(
      [on(0, 0), on(100, 0), off(150, 0), off(150, 100), curve(100, 100)],
      closed
    ).map((node) => (node.kind === 'oncurve' ? node.segmentType : 'off'))
  expect(types(true)).toEqual(['line', 'off', 'off', 'cubic', 'line'])
  expect(types(false)).toEqual(['line', 'off', 'off', 'cubic', 'line'])
})
