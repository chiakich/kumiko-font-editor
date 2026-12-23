import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { roundCorners } from '@/lib/corners/roundCorners'
import { sampleCorners, summarizeCorners } from '@/lib/corners/measureCorners'
import { readContour, writeContour } from '@/lib/curves/contour'
import { makePath, on } from '@/lib/curves/testOutlines'

const box = (width: number, height: number) =>
  makePath([on(0, 0), on(width, 0), on(width, height), on(0, height)])

const round = (path: PathData, radius: number) => {
  const contour = readContour(path)!
  const targets = contour.knots.map(({ id }) => ({
    knotId: id,
    radii: [radius],
  }))
  return writeContour(roundCorners([contour], targets, 'cubic').contours[0]!)
}
const measure = (paths: PathData[]) =>
  summarizeCorners(paths.map((path) => sampleCorners([path], 1000)))

it('finds the usual radius', () => {
  const paths = [...Array(5)].map(() => round(box(300, 200), 24))
  expect(measure([...paths, round(box(400, 400), 60)])).toMatchObject({
    outer: 24,
    hasRoundEnds: false,
    curveKind: 'cubic',
  })
})

it('finds strokes that end in half circles', () => {
  const { outer, hasRoundEnds } = measure(
    [...Array(6)].map(() => round(box(600, 70), 200))
  )
  expect(hasRoundEnds).toBe(true)
  expect(Math.abs(outer! - 35)).toBeLessThanOrEqual(1)
})

it('takes a font with a few round corners for a sharp one', () => {
  const sharp = [...Array(12)].map(() => box(300, 60))
  expect(measure([...sharp, round(box(300, 200), 20)])).toMatchObject({
    outer: null,
    roundsInner: false,
  })
})
