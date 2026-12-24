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
    findUsualThickness(
      sampleOf([
        [10, 60],
        [1, 200],
      ])
    )
  ).toEqual(usual)
})

it('is unknown with few characters or few of them that have the stroke', () => {
  expect(findUsualThickness(sampleOf([[4, 60]]))).toEqual({
    level: null,
    upright: null,
    isEven: false,
  })
  const brush = [...sampleOf([[12, 60]]), ...times(20, upright(80))]
  expect(findUsualThickness(brush)).toEqual({
    level: null,
    upright: 80,
    isEven: false,
  })
})

it('is unknown where strokes differ a lot, as those of a brush', () => {
  const brush = sampleOf([
    [5, 40],
    [5, 55],
    [5, 75],
  ])
  expect(findUsualThickness(brush)).toEqual({
    level: null,
    upright: 80,
    isEven: false,
  })
})

it('marks nothing in a font that has the same in its own characters', () => {
  const own = (count: number) =>
    findUsualThickness(
      sampleOf([
        [14, 60],
        [count, 200],
      ])
    )
  expect(own(1).isEven).toBe(true)
  expect(own(2)).toEqual({ ...usual, isEven: false })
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
  expect(judge([box(100, 300, 100, 30)], [150, 315])).toBeNull()
})

it('lets a stroke swell', () => {
  const foot: Array<[number, number]> = [
    [0, 320],
    [350, 320],
    [400, 300],
    [600, 300],
    [600, 400],
    [400, 400],
    [350, 380],
    [0, 380],
  ]
  const even = { level: 60, upright: 60, isEven: true }
  expect(judge([foot], [500, 350], even)).toBeNull()
  // Thick all along.
  expect(judge([level(100)], [500, 350], even)).toBe('thick')
})
