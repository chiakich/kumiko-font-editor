import { expect, it } from 'vitest'
import type { FontAxis, PathData } from '@/domain'
import { glyphOf, rect } from '@/lib/components/testParts'
import { planMasterBeginning } from '@/lib/glyph/beginningMaster'

const axisOf = (name: string): FontAxis => ({
  name,
  tag: name,
  label: name,
  minValue: 0,
  defaultValue: 0,
  maxValue: 100,
})
const place = (id: string, Weight: number, Width = 0) => ({
  id,
  name: id,
  location: { Weight, Width },
})
const font = {
  axes: { axes: [axisOf('Weight'), axisOf('Width')], mappings: [] },
  sources: {
    light: place('light', 0),
    medium: place('medium', 33),
    bold: place('bold', 100),
    wide: place('wide', 0, 100),
    boldWide: place('boldWide', 100, 100),
  },
}
const stem = (width: number) => [rect('stem', 0, 0, width, 800)]
const plan = (layers: Record<string, PathData[]>, masterId: string) => {
  const { kind, layer } = planMasterBeginning(
    glyphOf('湖', layers),
    font,
    masterId
  )
  return [kind, layer.paths[0]?.nodes[1]?.x]
}

it('interpolates only between masters that have the character', () => {
  const [light, bold] = [stem(100), stem(200)]
  expect(plan({ light, bold }, 'medium')).toEqual(['between', 133])
  expect(plan({ light, medium: bold }, 'bold')).toEqual(['copy', 100])
  expect(plan({ light, bold }, 'wide')).toEqual(['copy', 100])
  expect(plan({ light, bold, wide: stem(150) }, 'boldWide')).toEqual([
    'between',
    250,
  ])
  // Nothing tells what weight does there.
  expect(plan({ light, boldWide: bold }, 'bold')).toEqual(['copy', 100])
  expect(plan({ light, bold: [] }, 'medium')).toEqual(['copy', 100])
  expect(plan({ light: [] }, 'medium')).toEqual(['blank', undefined])
})

it('begins with the shape of masters that are all alike', () => {
  const alike = stem(100)
  expect(plan({ light: alike, bold: alike }, 'medium')).toEqual([
    'between',
    100,
  ])
})
