import { describe, expect, it } from 'vitest'
import {
  mapThroughPairs,
  toDesignAxis,
  toUserLocation,
  type AxisPair,
} from '@/font/axisMapping'
import { toDesignAxes, withMapEnds } from '@/font/designspaceLocation'
import type { FontAxis } from '@/domain'
import axisEnds from './cases/axis-ends.json'
import axisMap from './cases/axis-map.json'
import { expectClose } from './expectClose'

const makeAxis = (axis: Partial<FontAxis>): FontAxis => ({
  name: 'Weight',
  label: 'Weight',
  tag: 'wght',
  minValue: 0,
  defaultValue: 0,
  maxValue: 100,
  ...axis,
})

describe('maps of an axis', () => {
  it.each(axisMap.cases)('$name', ({ map, toDesign, toUser }) => {
    const mapping = map as [number, number][]
    for (const [value, expected] of toDesign) {
      expectClose(mapThroughPairs(value!, mapping), expected)
    }
    for (const [value, expected] of toUser) {
      const user = toUserLocation({ Weight: value!, Other: 3 }, [
        makeAxis({ mapping }),
      ])
      expectClose(user, { Weight: expected, Other: 3 })
    }
  })

  it('takes the result of an entry without arithmetic', () => {
    const pairs: AxisPair[] = [
      [0.1, 0.3],
      [0.7, 1e17],
      [3, 1 / 3],
    ]
    for (const [from, to] of pairs)
      expect(mapThroughPairs(from, pairs)).toBe(to)
  })

  it('leaves out axes that a location does not name', () => {
    const axis = makeAxis({ mapping: [[0, 10]] })
    expect(toUserLocation({}, [axis])).toEqual({})
  })
})

describe('axes in design units', () => {
  it.each(axisEnds.cases)('$name, $user', (item) => {
    const mapping = item.map as [number, number][]
    if (item.userValues) {
      const axis = makeAxis({
        mapping,
        values: item.userValues,
        defaultValue: item.userDefault,
      })
      expect(toDesignAxis(axis)).toEqual(
        makeAxis({
          values: item.designValues,
          defaultValue: item.designDefault,
          minValue: Math.min(...item.designValues),
          maxValue: Math.max(...item.designValues),
        })
      )
      return
    }
    const [minValue, defaultValue, maxValue] = item.user!
    const [start, middle, end] = item.design!
    const axis = toDesignAxis(
      makeAxis({ mapping, minValue, defaultValue, maxValue })
    )
    expect(axis).not.toHaveProperty('mapping')
    expectClose(
      [axis.minValue, axis.defaultValue, axis.maxValue],
      [Math.min(start!, end!), middle, Math.max(start!, end!)]
    )
  })

  it('leaves axes without a map as they are', () => {
    const plain = makeAxis({ name: 'Width' })
    const mapped = makeAxis({ mapping: [[0, 10]] })
    expect(toDesignAxes([plain, mapped])[0]).toBe(plain)
  })

  it('gives the ends of a backward map entries of their own', () => {
    const axis = makeAxis({
      defaultValue: 50,
      mapping: [
        [20, 80],
        [60, 40],
      ],
    })
    expect(withMapEnds(axis).mapping).toEqual([
      [0, 60],
      [20, 80],
      [50, 50],
      [60, 40],
      [100, 80],
    ])
  })
})
