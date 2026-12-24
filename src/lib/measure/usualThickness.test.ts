import { expect, it } from 'vitest'
import type { Point } from '@/sceneView/SceneView'
import { VarPackedPath } from '@/font/VarPackedPath'
import { readInk } from '@/lib/measure/ink'
import { measureThickness } from '@/lib/measure/measureInk'
import {
  findUsualThickness,
  judgeThickness,
  sampleCharacter,
} from '@/lib/measure/usualThickness'

const inkOf = (...contours: Array<Array<[number, number]>>) =>
  readInk([
    VarPackedPath.fromUnpackedContours(
      contours.map((points) => ({
        points: points.map(([x, y]): Point => ({ x, y, type: 'onCurve' })),
        isClosed: true,
      }))
    ),
  ])
const box = (
  x: number,
  y: number,
  width: number,
  height: number
): Array<[number, number]> => [
  [x, y],
  [x + width, y],
  [x + width, y + height],
  [x, y + height],
]
const level = (size: number, y = 300) => box(100, y, 600, size)
const upright = (size: number) => box(800, 0, size, 700)

const times = (count: number, ...contours: Array<Array<[number, number]>>) =>
  Array.from({ length: count }, () => sampleCharacter(inkOf(...contours), 1000))
const sampleOf = (sizes: Array<[number, number]>) =>
  sizes.flatMap(([count, size]) => times(count, level(size), upright(80)))

const findUsual = (sample: ReturnType<typeof sampleOf>) =>
  findUsualThickness(sample, 1000)

const usual = { level: 60, upright: 80, isEven: true }
const judge = (
  contours: Array<Array<[number, number]>>,
  at: [number, number],
  known = usual
) => {
  const ink = inkOf(...contours)
  const stroke = measureThickness(ink, { x: at[0], y: at[1] })!
  expect(stroke.way).not.toBeNull()
  return judgeThickness(ink, stroke, known)
}

it('takes the middle one, which an odd character does not move', () => {
  expect(
    findUsual(
      sampleOf([
        [10, 60],
        [1, 200],
      ])
    )
  ).toEqual(usual)
})

it('is unknown with few characters or few of them that have the stroke', () => {
  expect(findUsual(sampleOf([[4, 60]]))).toEqual({
    level: null,
    upright: null,
    isEven: false,
  })
  const brush = [...sampleOf([[12, 60]]), ...times(20, upright(80))]
  expect(findUsual(brush)).toEqual({
    level: null,
    upright: 80,
    isEven: false,
  })
})

it('marks nothing where level sides are too short, as those of a brush', () => {
  const withLength = (length: number) =>
    findUsual(times(10, box(100, 300, length, 30), upright(80)))
  expect(withLength(300)).toEqual({ level: 30, upright: 80, isEven: true })
  expect(withLength(200)).toEqual({ level: 30, upright: 80, isEven: false })
})

it('goes on marking in a small font with some wrong strokes', () => {
  const some = sampleOf([
    [6, 60],
    [3, 200],
  ])
  expect(findUsual(some)).toEqual(usual)
})

it('marks only what is clearly off', () => {
  const at = (size: number) => judge([level(size)], [300, 300 + size / 2])
  expect([32, 34, 60, 95].map(at)).toEqual(['thin', null, null, null])
  expect(at(115)).toBe('thick')
  expect(
    judge([level(115)], [300, 310], { ...usual, isEven: false })
  ).toBeNull()
})

it('lets a thick level stroke be where level strokes are thin', () => {
  const ming = { level: 25, upright: 80, isEven: true }
  expect(judge([level(110)], [300, 310], ming)).toBeNull()
  expect(judge([level(115)], [300, 310], ming)).toBe('thick')
})

it('lets a stroke be thin where there is no room, or where it is short', () => {
  const rows = (white: number) =>
    [0, 1, 2].map((row) => level(30, row * (30 + white)))
  expect(judge(rows(30), [300, 75])).toBeNull()
  expect(judge(rows(70), [300, 115])).toBe('thin')
  // A crack along a stroke, with more room on the other side.
  expect(judge([level(30), level(60, 340)], [300, 315])).toBeNull()
})

it('lets a tip be thin', () => {
  const at = (length: number) => judge([box(100, 300, length, 30)], [150, 315])
  expect(at(140)).toBeNull()
  expect(at(200)).toBe('thin')
  // Short on both sides of an upright, but the same stroke.
  expect(
    judge([box(100, 300, 280, 30), box(210, 0, 60, 700)], [150, 315])
  ).toBe('thin')
})

const even = { level: 60, upright: 60, isEven: true }

it('lets a stroke swell', () => {
  const swelling = (length: number): Array<[number, number]> => [
    [0, 340],
    [300, 340],
    [340, 300],
    [340 + length, 300],
    [420 + length, 340],
    [900, 340],
    [900, 400],
    [0, 400],
  ]
  expect(judge([swelling(60)], [370, 350], even)).toBeNull()
  // As thick for longer than it is thick.
  expect(judge([swelling(160)], [420, 350], even)).toBe('thick')
})

it('lets a curve be thin', () => {
  const side = (radius: number) =>
    Array.from({ length: 31 }, (_, index): [number, number] => {
      const angle = ((index * 3 - 135) * Math.PI) / 180
      return [radius * Math.cos(angle), radius * Math.sin(angle)]
    })
  const curve = [...side(430), ...side(400).reverse()]
  expect(judge([curve], [0, -415], even)).toBeNull()
})
