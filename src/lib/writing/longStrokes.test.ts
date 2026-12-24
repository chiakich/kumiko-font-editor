import { expect, it } from 'vitest'
import type { PathNode } from '@/domain'
import { distance, pointAt, type Curve, type Point } from '@/lib/curves/bezier'
import { listSegments } from '@/lib/strokes/strokeLine'
import { fitLine } from '@/lib/writing/fitLine'
import { finishHandwriting } from '@/lib/writing/handwriting'
import { traceInk } from '@/lib/writing/inkEdge'
import { isFaithful, outlineInk } from '@/lib/writing/inkOutline'
import { STEP } from '@/lib/writing/smooth'
import { drawByHand } from '@/lib/writing/testHands'

const at = (x: number, y: number): Point => ({ x, y })

const ARC: Curve[] = [
  [at(100, 400), at(700, 1000), at(1300, 1000), at(1950, 400)],
]
const WAVE: Curve[] = [0, 1].map((bend) => {
  const [x, height] = [100 + bend * 920, bend % 2 ? -510 : 510]
  return [
    at(x, 820),
    at(x + 330, 820 + height),
    at(x + 590, 820 + height),
    at(x + 920, 820),
  ]
})

const write = (curves: Curve[], seed: number) =>
  finishHandwriting(
    drawByHand(curves, {
      seed,
      speed: 3,
      pressureAt: (share) =>
        0.45 * Math.min(1, share * 10) * Math.min(1, (1 - share) * 10),
    }),
    { weight: { x: 40, y: 30 }, shake: 4, isEven: false, isFlat: false }
  ).ink

const countPoints = (nodes: PathNode[]) =>
  nodes.filter(({ kind }) => kind === 'oncurve').length

it.each([
  ['arc', ARC, 1],
  ['wave', WAVE, 11],
])('keeps the curves of a long %s at 2048 units', (_, curves, seed) => {
  const contours = outlineInk(write(curves, seed), { kind: 'cubic' })
  expect(contours).toHaveLength(1)
  expect(countPoints(contours[0]!)).toBeLessThan(25)
})

it('notices an outline that is really off, in a small and in a large font', () => {
  const ink = write(ARC, 1)
  const [sides] = traceInk(ink)
  const [nodes] = outlineInk(ink, { kind: 'cubic' })
  const longest = nodes!.reduce(
    (most, node, index) => {
      const next = nodes![(index + 1) % nodes!.length]!
      return node.kind === 'offcurve' && distance(node, next) > most.length
        ? { index, length: distance(node, next) }
        : most
    },
    { index: 0, length: 0 }
  )
  const bend = (by: number) =>
    nodes!.map((node, index) =>
      index === longest.index
        ? { ...node, x: node.x + by, y: node.y - by }
        : node
    )
  for (const unitsPerEm of [1000, 2048]) {
    const options = { unitsPerEm }
    expect(isFaithful(sides!, bend(0), options)).toBe(true)
    expect(isFaithful(sides!, bend(40), options)).toBe(false)
    expect(isFaithful(sides!, nodes!.toReversed(), options)).toBe(false)
  }
  // Six units off matter in a font of 1000 units more than in one of 2048.
  expect(isFaithful(sides!, bend(10), { unitsPerEm: 1000 })).toBe(false)
  expect(isFaithful(sides!, bend(10), { unitsPerEm: 2048 })).toBe(true)
})

it('keeps every bend of a line with very many', () => {
  const points = Array.from({ length: 2500 }, (_, index) =>
    at(index * STEP, 400 + 45 * Math.sin((index * STEP) / 38))
  )
  const line = listSegments(fitLine(points, 6)).flatMap(({ curve }) =>
    Array.from({ length: 30 }, (_, step) => pointAt(curve, step / 30))
  )
  const away = points
    .filter((_, index) => index % 5 === 0)
    .map((point) => Math.min(...line.map((other) => distance(point, other))))
  expect(Math.max(...away)).toBeLessThan(16)
})
