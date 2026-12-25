import { expect, it } from 'vitest'
import { listSourcesTogether } from '@/font/fittingLayers'

const axis = (name: string, values?: number[]) => ({
  name,
  tag: name,
  minValue: 0,
  defaultValue: 0,
  maxValue: 1000,
  values,
})
const source = (id: string, location: Record<string, number>) => ({
  id,
  name: id,
  location,
})
const sources = {
  light: source('light', { wght: 0, ital: 0 }),
  bold: source('bold', { wght: 1000, ital: 0 }),
  italic: source('italic', { wght: 0, ital: 1 }),
}
const list = (axes: ReturnType<typeof axis>[], id = 'light') =>
  listSourcesTogether(
    { axes: { axes, mappings: [] }, sources } as never,
    id
  ).map((other) => other.id)

it('lists the masters that are interpolated with this one', () => {
  expect(list([axis('wght'), axis('ital', [0, 1])])).toEqual(['bold'])
  expect(list([axis('wght'), axis('ital', [0, 1])], 'italic')).toEqual([])
})

it('lists none where nothing is interpolated', () => {
  expect(list([axis('ital', [0, 1])])).toEqual([])
  expect(list([axis('wght')], 'gone')).toEqual([])
})
