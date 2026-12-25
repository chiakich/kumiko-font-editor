import { describe, expect, it } from 'vitest'
import {
  interpolateMasters,
  type InterpolationAxis,
} from '@/font/interpolation/interpolateMasters'
import { normaliseOnAxis } from '@/font/interpolation/masterShares'
import broken from './cases/broken.json'
import corrected from './cases/corrected.json'
import discrete from './cases/discrete.json'
import missing from './cases/missing.json'
import normalise from './cases/normalise.json'
import values from './cases/values.json'
import weights from './cases/weights.json'
import { expectClose } from './expectClose'

type Location = Record<string, number>

interface Case {
  name: string
  axes: InterpolationAxis[]
  masters: Location[]
  values: unknown[]
  results: Array<{
    at: Location
    value?: unknown
    problems?: string[]
    throws?: boolean
  }>
}

const weight = { name: 'wght', minValue: 0, defaultValue: 0, maxValue: 100 }
const italic = {
  name: 'ital',
  values: [0, 1],
  minValue: 0,
  defaultValue: 0,
  maxValue: 1,
}
const MASTERS_OF_MISSING = [
  {},
  { wght: 100 },
  { wdth: 100 },
  { wght: 100, wdth: 100 },
  { wght: 50 },
  { ital: 1 },
  { ital: 1, wght: 100 },
]

const run = ({ axes, masters, values: list, results }: Omit<Case, 'name'>) => {
  const input = { axes, locations: masters, values: list }
  const before = structuredClone(input)
  for (const { at, value, problems = [], throws } of results) {
    if (throws) {
      expect(() => interpolateMasters(input)(at)).toThrow(Error)
      continue
    }
    const answer = interpolateMasters(input)(at)
    expect(answer.problems.map(({ kind }) => kind)).toEqual(problems)
    expectClose(answer.value, value)
  }
  expect(input).toEqual(before)
}

describe('the place on an axis', () => {
  it.each(normalise.cases)(
    '$value from $min, $default, $max',
    ({ min, default: defaultValue, max, value, ...wanted }) => {
      const place = () =>
        normaliseOnAxis(value, {
          name: 'wght',
          minValue: min,
          defaultValue,
          maxValue: max,
        })
      if ('throws' in wanted) expect(place).toThrow('in order')
      else expectClose(place(), wanted.expected)
    }
  )
})

describe('interpolated values', () => {
  const lists = { values, discrete, broken, corrected }
  const cases = Object.entries(lists).flatMap(([file, list]) =>
    (list.cases as unknown as Case[]).map(
      (item) => [`${file}: ${item.name}`, item] as const
    )
  )
  it.each(cases)('%s', (_, item) => run(item))

  it('leaves out masters without a value', () => {
    const axes = [weight, { ...weight, name: 'wdth' }, italic]
    for (const item of missing.cases as unknown as Case[]) {
      run({ ...item, axes, masters: MASTERS_OF_MISSING })
    }
  })
})

describe('the share of each master', () => {
  const cases = weights.cases as unknown as Array<
    Omit<Case, 'values' | 'results'> & { weights: Case['results'] }
  >
  it.each(cases)('$name', ({ axes, masters, weights: results }) => {
    const units = masters.map((_, row) =>
      masters.map((_, column) => (row === column ? 1 : 0))
    )
    run({ axes, masters, values: units, results })
  })

  it('does not depend on the order of the masters', () => {
    for (const { axes, masters, weights: results } of cases) {
      const ids = masters.map((_, index) => index * index + 1)
      const at = results.at(-1)!.at
      const { value } = interpolateMasters({
        axes,
        locations: masters,
        values: ids,
      })(at)
      const turned = interpolateMasters({
        axes,
        locations: masters.toReversed(),
        values: ids.toReversed(),
      })(at)
      expectClose(turned.value, value)
    }
  })
})

describe('interpolateMasters', () => {
  const threeWeights = [{}, { wght: 40 }, { wght: 100 }]

  it('answers for one place after another', () => {
    const at = interpolateMasters({
      axes: [weight],
      locations: threeWeights,
      values: [0, 10, 40],
    })
    const answers = [0, 20, 40, 70, 100, 20].map((wght) => at({ wght }).value)
    expectClose(answers, [0, 5, 10, 25, 40, 5])
  })

  it('fades to the end of the axis when the last master is missing', () => {
    const at = interpolateMasters({
      axes: [weight],
      locations: threeWeights,
      values: [0, 10, null],
    })
    const answers = [20, 40, 70, 85, 100].map((wght) => at({ wght }).value)
    expectClose(answers, [5, 10, 5, 2.5, 0])
  })

  it('gives a master and what all of them share without rounding', () => {
    const at = interpolateMasters({
      axes: [weight],
      locations: threeWeights,
      values: [
        [0.1, -0, 1 / 3],
        [0.1, -0, 1e17],
        [0.1, 7, 0.7],
      ],
    })
    expect(at({ wght: 40 }).value).toEqual([0.1, -0, 1e17])
    for (let wght = 1; wght < 40; wght += 1) {
      expect(at({ wght }).value.slice(0, 2)).toEqual([0.1, -0])
    }
  })

  it('never hands out a list of a master to change', () => {
    const light = { widths: [1, 2] }
    const at = interpolateMasters({
      axes: [weight],
      locations: [{}, { wght: 100 }],
      values: [light, { widths: [3, 4] }],
    })
    at({}).value.widths[0] = 99
    expect(light.widths).toEqual([1, 2])
  })

  it('reports a bad set and values that do not match together', () => {
    const { value, problems } = interpolateMasters<number[]>({
      axes: [weight],
      locations: [{ wght: 40 }, { wght: 100 }],
      values: [[1], [1, 2]],
    })({ wght: 90 })
    expect(value).toEqual([1, 2])
    expect(problems.map(({ kind }) => kind)).toEqual([
      'bad-master-set',
      'values-do-not-match',
    ])
  })

  it('says where a master is missing and what stands in', () => {
    const { problems } = interpolateMasters({
      axes: [weight, italic],
      locations: [{}, { wght: 100 }],
      values: [1, 2],
    })({ ital: 1 })
    expect(problems).toMatchObject([{ wanted: 'ital 1', used: 'ital 0' }])
    expect(problems[0]!.message).toContain('ital 1')
  })

  it.each([
    ['a missing entry and an undefined one', { a: 1, b: undefined }, { a: 1 }],
    ['null and a record', { a: null }, { a: {} }],
    ['a list and a record', { a: [] }, { a: {} }],
    ['a number and null', { a: 1 }, { a: null }],
  ])('does not match %s', (_, light, bold) => {
    const { value, problems } = interpolateMasters<object>({
      axes: [weight],
      locations: [{}, { wght: 100 }],
      values: [light, bold],
    })({ wght: 10 })
    expect(value).toEqual(light)
    expect(problems).toMatchObject([{ kind: 'values-do-not-match' }])
  })

  it('throws for an axis with an end that is no number', () => {
    expect(() =>
      interpolateMasters({
        axes: [{ ...weight, maxValue: NaN }],
        locations: [{}],
        values: [1],
      })
    ).toThrow('wght')
  })
})
