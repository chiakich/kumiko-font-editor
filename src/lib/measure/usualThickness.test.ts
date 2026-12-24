import { expect, it } from 'vitest'
import {
  findUsualThickness,
  judgeThickness,
} from '@/lib/measure/usualThickness'

const times = (count: number, level: number | null, upright: number | null) =>
  Array.from({ length: count }, () => ({ level, upright }))

it('takes the middle one, which a few odd characters do not move', () => {
  const glyphs = [...times(10, 60, 80), ...times(3, 200, 10)]
  expect(findUsualThickness(glyphs)).toEqual({ level: 60, upright: 80 })
})

it('is unknown with few characters or few of them that have the stroke', () => {
  expect(findUsualThickness(times(4, 60, 80))).toEqual({
    level: null,
    upright: null,
  })
  const brush = [...times(12, 60, 80), ...times(20, null, 80)]
  expect(findUsualThickness(brush)).toEqual({ level: null, upright: 80 })
})

it('marks only what is clearly off', () => {
  const usual = { level: 60, upright: 70 }
  const judge = (size: number) => judgeThickness(size, 'level', usual)
  expect([32, 34, 60, 95].map(judge)).toEqual(['thin', null, null, null])
  expect(judge(99)).toBe('thick')
  expect(judgeThickness(500, 'level', { ...usual, level: null })).toBeNull()
})

it('lets a thick level stroke be where level strokes are thin', () => {
  const ming = { level: 25, upright: 80 }
  expect(judgeThickness(110, 'level', ming)).toBeNull()
  expect(judgeThickness(115, 'level', ming)).toBe('thick')
})
