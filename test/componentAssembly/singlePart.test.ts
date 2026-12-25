import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { measureGap } from '@/lib/components/partSpacing'
import {
  createPartFitter,
  type PartOrigin,
  type PartPlace,
} from '@/lib/components/singlePart'

type Bar = [xMin: number, yMin: number, xMax: number, yMax: number]

const bar = ([xMin, yMin, xMax, yMax]: Bar, index: number): PathData => ({
  id: `p${index}`,
  closed: true,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], node) => ({
    id: `p${index}-${node}`,
    x: x!,
    y: y!,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})

const ladder = (xMin: number, xMax: number, stem = 60): Bar[] => [
  [xMin, 0, xMin + stem, 800],
  [xMax - stem, 0, xMax, 800],
  ...[0, 380, 760].map((y): Bar => [xMin + 30, y, xMax - 30, y + 40]),
]
const box = (x1: number, x2: number) => ({ x1, y1: 0, x2, y2: 200 })
const left = box(10, 80)
const right = box(90, 190)

// With a ladder on the left that is 80 away.
const origin = (character: string, stem?: number): PartOrigin => ({
  character,
  slot: { form: '月', box: right, siblings: [left] },
  drawn: {
    paths: [...ladder(60, 390), ...ladder(470, 940, stem)].map(bar),
    advanceWidth: 1000,
  },
  outlines: [5, 6, 7, 8, 9],
})
const alone: PartOrigin = {
  character: '月',
  slot: { form: '月', box: box(0, 200), siblings: [] },
  drawn: { paths: ladder(100, 900).map(bar), advanceWidth: 1000 },
  outlines: [0, 1, 2, 3, 4],
}
const placeBeside = (xMax: number): PartPlace => ({
  slot: { form: '月', box: right, siblings: [left] },
  advanceWidth: 1000,
  verticalBox: { top: 800, bottom: 0 },
  beside: ladder(60, xMax).map(bar),
})

// A part that is only moved stays as it is drawn.
const fit = (origins: PartOrigin[], place: PartPlace, origin: PartOrigin) =>
  createPartFitter(origins, place)(
    origin,
    origin.outlines.map((index) => origin.drawn.paths[index]!)
  )?.paths ?? null

it('gives a part of another size the size that it has beside others', () => {
  const place = placeBeside(390)
  const paths = fit([origin('明'), alone], place, alone)!

  expect(getPathsBounds(paths)).toMatchObject({ yMin: 0, yMax: 800 })
  expect(getPathsBounds(paths)!.xMin).toBeGreaterThan(440)
  expect(getPathsBounds(paths)!.xMax).toBeLessThan(960)
  expect(measureStemWidths(paths)!.x).toBeCloseTo(60, -1)
})

it('stays clear of a neighbour that reaches into its place', () => {
  const place = placeBeside(500)
  const fitted = fit([origin('明')], place, origin('明'))!

  expect(measureGap(fitted, place.beside)).toBeGreaterThan(40)
  expect(getPathsBounds(fitted)!.xMax).toBe(940)
})

it('takes the weight that the part has in other characters', () => {
  const thin = origin('朋', 50)
  const paths = fit(
    [origin('明'), origin('胡'), origin('期'), thin],
    placeBeside(390),
    thin
  )!

  expect(measureStemWidths(paths)!.x).toBeCloseTo(60, 0)
})

it('leaves outlines alone that it cannot fit', () => {
  const [first, ...others] = alone.drawn.paths
  const open = {
    ...alone,
    drawn: { ...alone.drawn, paths: [{ ...first!, closed: false }, ...others] },
  }

  expect(fit([origin('明'), open], placeBeside(390), open)).toBeNull()
})
