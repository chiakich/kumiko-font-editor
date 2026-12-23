import { expect, it } from 'vitest'
import { addImpliedPoints, listQuadraticHandles } from '@/domain/impliedPoints'
import { curve, makePath, off, on, quad } from '@/lib/curves/testOutlines'

const describePoints = (path: ReturnType<typeof makePath>) =>
  addImpliedPoints(path).nodes.map((node) =>
    node.kind === 'oncurve'
      ? [node.x, node.y, node.segmentType]
      : [node.x, node.y]
  )

it('adds the points between the handles of one segment', () => {
  expect(
    describePoints(
      makePath([
        on(0, 0),
        off(0, 100),
        off(101, 200),
        off(300, 200),
        quad(300, 0),
      ])
    )
  ).toEqual([
    [0, 0, 'line'],
    [0, 100],
    [50.5, 150, 'quadratic'],
    [101, 200],
    [200.5, 200, 'quadratic'],
    [300, 200],
    [300, 0, 'quadratic'],
  ])
})

it('reads the closing segment across the end of the array', () => {
  expect(
    describePoints(
      makePath([off(20, 0), quad(0, 0), on(100, 0), off(100, 80), off(20, 80)])
    )
  ).toEqual([
    [20, 0],
    [0, 0, 'quadratic'],
    [100, 0, 'line'],
    [100, 80],
    [60, 80, 'quadratic'],
    [20, 80],
    [20, 40, 'quadratic'],
  ])
})

it('gives points to a contour of handles alone', () => {
  const square = [off(0, 0), off(100, 0), off(100, 100), off(0, 100)]
  expect(describePoints(makePath(square))).toEqual([
    [0, 0],
    [50, 0, 'quadratic'],
    [100, 0],
    [100, 50, 'quadratic'],
    [100, 100],
    [50, 100, 'quadratic'],
    [0, 100],
    [0, 50, 'quadratic'],
  ])
})

it('leaves other outlines as they are', () => {
  const cubic = makePath([on(0, 0), off(0, 50), off(100, 50), curve(100, 0)])
  const closing = makePath([curve(0, 0), on(100, 0), off(100, 50), off(0, 50)])
  const single = makePath([on(0, 0), off(50, 90), quad(100, 0)])
  const open = makePath([off(0, 0), off(50, 0)], false)
  for (const path of [cubic, closing, single, open, makePath([off(1, 1)])]) {
    expect(addImpliedPoints(path)).toBe(path)
  }
  expect(listQuadraticHandles(closing)).toEqual([false, false, false, false])
})
