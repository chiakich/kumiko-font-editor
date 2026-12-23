import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { splitAt } from '@/lib/curves/bezier'
import { readContour } from '@/lib/curves/contour'
import { deleteNodesKeepingShape } from '@/lib/curves/deleteNodes'
import {
  curve,
  listPoints,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'

const remove = (path: PathData, ...indices: number[]) =>
  deleteNodesKeepingShape(
    readContour(path)!,
    new Set(indices.map((index) => path.nodes[index]!.id))
  )

const cutCurve = () => {
  const [left, right] = splitAt(
    [
      { x: 0, y: 0 },
      { x: 0, y: 160 },
      { x: 120, y: 300 },
      { x: 300, y: 300 },
    ],
    0.5
  )
  return makePath([
    on(0, 0),
    ...left.slice(1, 3).map(({ x, y }) => off(x, y)),
    curve(left[3]!.x, left[3]!.y),
    ...right.slice(1, 3).map(({ x, y }) => off(x, y)),
    curve(300, 300),
    on(300, 0),
  ])
}

describe('deleteNodesKeepingShape', () => {
  it('fits one curve over the gap', () => {
    const path = cutCurve()
    const result = remove(path, 3)!
    expect(listPoints(result)).toEqual([
      [0, 0],
      [0, 160],
      [120, 300],
      [300, 300],
      [300, 0],
    ])
    expect(result.nodes[1]!.id).toBe(path.nodes[1]!.id)
    expect(result.nodes[2]!.id).toBe(path.nodes[5]!.id)
  })

  it('does the same when the handles are selected too', () => {
    expect(remove(cutCurve(), 2, 3, 4)!.nodes).toHaveLength(5)
  })

  it('stays a corner between lines', () => {
    const path = makePath([on(0, 0), on(100, 0), on(100, 100), on(0, 100)])
    expect(listPoints(remove(path, 1)!)).toEqual([
      [0, 0],
      [100, 100],
      [0, 100],
    ])
  })

  it('fits a curve over a line and a curve', () => {
    const path = makePath([
      on(0, 0),
      on(0, 50),
      off(0, 100),
      off(50, 150),
      curve(100, 150),
      on(100, 0),
    ])
    const result = remove(path, 1)!
    expect(result.nodes.map(({ kind }) => kind)).toEqual([
      'oncurve',
      'offcurve',
      'offcurve',
      'oncurve',
      'oncurve',
    ])
    expect(measureChange(path, result)).toBeLessThan(5)
  })

  it('turns a segment to a line when only its handles go', () => {
    const path = cutCurve()
    const result = remove(path, 1)!
    expect(listPoints(result).slice(0, 2)).toEqual([
      [0, 0],
      [path.nodes[3]!.x, path.nodes[3]!.y],
    ])
    expect(result.nodes[1]).toMatchObject({ segmentType: 'line' })
  })

  it('goes over the start of a closed contour', () => {
    const path = makePath([
      curve(300, 0),
      off(300, -100),
      off(200, -150),
      curve(150, -150),
      on(0, 0),
      off(0, 100),
      off(300, 100),
    ])
    const result = remove(path, 0)!
    expect(result.nodes.map(({ kind }) => kind)).toEqual([
      'oncurve',
      'oncurve',
      'offcurve',
      'offcurve',
    ])
    expect(result.nodes[0]).toMatchObject({ x: 150, segmentType: 'cubic' })
  })

  it('shortens an open path at its ends', () => {
    const path = makePath(
      [
        on(0, 0),
        off(0, 50),
        off(50, 100),
        curve(100, 100),
        off(150, 100),
        off(200, 50),
        curve(200, 0),
      ],
      false
    )
    expect(listPoints(remove(path, 6)!)).toEqual(listPoints(path).slice(0, 4))
    expect(listPoints(remove(path, 0)!)).toEqual(listPoints(path).slice(3))
  })

  it('leaves one point, or no path at all', () => {
    const path = makePath([on(0, 0), off(0, 50), off(50, 100), curve(100, 100)])
    expect(listPoints(remove(path, 3)!)).toEqual([[0, 0]])
    expect(remove(path, 0, 3)).toBeNull()
  })

  it('keeps quadratic curves quadratic', () => {
    const path = makePath([
      on(0, 0),
      off(0, 100),
      quad(60, 150),
      off(120, 200),
      quad(240, 200),
      on(240, 0),
    ])
    const result = remove(path, 2)!
    expect(listPoints(result)).toEqual([
      [0, 0],
      [0, 200],
      [240, 200],
      [240, 0],
    ])
    expect(result.nodes[2]).toMatchObject({ segmentType: 'quadratic' })
  })

  it('gives the same kinds of points whatever the shape', () => {
    const kindsOf = (path: PathData) =>
      remove(path, 3)!.nodes.map(({ kind }) => kind)
    const odd = cutCurve()
    odd.nodes = odd.nodes.map((node, index) =>
      index % 2 ? { ...node, x: node.x - 90, y: node.y + 70 } : node
    )
    expect(kindsOf(odd)).toEqual(kindsOf(cutCurve()))
  })
})
