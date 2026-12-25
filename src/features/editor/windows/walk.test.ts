import { expect, it } from 'vitest'
import { extendWalk, findNext } from '@/features/editor/windows/walk'
import { fontOf, glyphOf } from '@/lib/components/testParts'

const { glyphs } = fontOf(
  [...'一丁七丈三'].map((id) => glyphOf(id, { light: [] }))
)
const next = (glyphId: string | null, todo: string, walk = '一丁七三') =>
  findNext([...walk], glyphId, glyphs, ({ id }) => todo.includes(id))

it('goes on to the next that is not finished, and then to the skipped', () => {
  expect(next('一', '丁七三')).toBe('丁')
  expect(next('一', '七三')).toBe('七')
  expect(next('三', '丁七三')).toBe('丁')
  expect(next('三', '三')).toBeNull()
  expect(next('三', '')).toBeNull()
})

it('goes on from where a character would be that is not in the list', () => {
  expect(next('丈', '一丁七三')).toBe('三')
  expect(next('丈', '一丁七')).toBe('一')
  expect(next(null, '丁七')).toBe('丁')
})

it('keeps the place of a character that has left the list', () => {
  const walk = [...'一丁七']
  expect(extendWalk(walk, [...'一七'])).toBe(walk)
  expect(extendWalk(walk, [...'一七丈三'])).toEqual([...'一丁七丈三'])
  expect(extendWalk([...'七'], [...'一七'])).toEqual([...'一七'])
})
