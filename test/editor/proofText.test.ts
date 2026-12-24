import { expect, it } from 'vitest'
import {
  buildOwnItems,
  buildUsualItems,
  placeItems,
} from '@/features/editor/proof/proofText'

const item = (character: string) => ({ character, glyphId: character })
const join = (items: Array<{ character: string }>) =>
  items.map(({ character }) => character).join('')
const inFont = (character: string) => (character === '缺' ? null : character)

it('brings the glyph back among its neighbours', () => {
  const neighbours = Array.from('甲乙丙丁戊己庚辛').map(item)
  expect(join(buildUsualItems(item('X'), neighbours, 12))).toBe(
    '甲乙X丙丁戊己X庚辛甲乙'
  )
  expect(join(buildUsualItems(item('X'), [], 12))).toBe('X')
})

it('puts the glyph into a sentence that does not have it', () => {
  expect(join(buildOwnItems('我們造字', item('X'), inFont))).toBe('我們X造字')
  expect(join(buildOwnItems('造X字', item('X'), inFont))).toBe('造X字')
  expect(join(buildOwnItems('字', item('X'), inFont))).toBe('字X')
  expect(join(buildOwnItems('X\n葛\u{E0100}字', item('X'), inFont))).toBe(
    'X 葛字'
  )
  expect(
    join(buildOwnItems('X\u200B甲\u200D乙\u2060', item('X'), inFont))
  ).toBe('X甲乙')
  expect(buildOwnItems('缺', item('X'), inFont)[0]).toEqual({
    character: '缺',
    glyphId: null,
  })
})

const shown = (count: number, current: number, rows = 1) =>
  placeItems(
    Array<number>(count).fill(10),
    Array<number>(count).fill(0),
    current,
    40,
    rows
  )

it('fills the rows and stops', () => {
  expect(shown(20, 0, 2)).toEqual([
    { index: 0, row: 0, x: 0 },
    { index: 1, row: 0, x: 10 },
    { index: 2, row: 0, x: 20 },
    { index: 3, row: 0, x: 30 },
    { index: 4, row: 1, x: 0 },
    { index: 5, row: 1, x: 10 },
    { index: 6, row: 1, x: 20 },
    { index: 7, row: 1, x: 30 },
  ])
})

it('moves along a long sentence to the glyph', () => {
  for (let current = 0; current < 20; current += 1) {
    expect(shown(20, current).map(({ index }) => index)).toContain(current)
  }
})

it('kerns within a row but not at its start', () => {
  const placed = placeItems([10, 10, 10, 10], [0, -4, -4, -4], 0, 25, 2)
  expect(placed).toEqual([
    { index: 0, row: 0, x: 0 },
    { index: 1, row: 0, x: 6 },
    { index: 2, row: 0, x: 12 },
    { index: 3, row: 1, x: 0 },
  ])
})
