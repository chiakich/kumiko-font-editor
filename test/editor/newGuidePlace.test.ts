import { expect, it } from 'vitest'
import { findNewGuidePlace } from '@/features/editor/canvas/utils/newGuidePlace'
import { shortenName } from '@/sceneView/layers/guidelines'

const body = { xMin: 0, yMin: -120, xMax: 1000, yMax: 880 }
const all = { xMin: -500, yMin: -500, xMax: 1500, yMax: 1500 }
const find = (rest: Partial<Parameters<typeof findNewGuidePlace>[0]>) =>
  findNewGuidePlace({
    angle: 0,
    body,
    view: all,
    guides: [],
    gap: 24,
    ...rest,
  })

it('starts in the middle of the body when all of it is visible', () => {
  expect(find({})).toEqual({ x: 500, y: 380, angle: 0 })
})

it('uses what is visible of the glyph, in whole units', () => {
  const view = { xMin: 810.3, yMin: 700, xMax: 1200, yMax: 791.7 }
  expect(find({ view, gap: 2.2 })).toEqual({ x: 905, y: 746, angle: 0 })
  const beside = { xMin: 2000, yMin: 0, xMax: 2100, yMax: 100 }
  expect(find({ view: beside })).toMatchObject({ x: 2050, y: 50 })
})

it('goes beside guides of the same direction', () => {
  const guides = [
    { x: 0, y: 380, angle: 180 },
    { x: 500, y: 0, angle: 90 },
  ]
  const second = find({ guides })
  expect(Math.abs(second.y - 380)).toBe(24)
  const third = find({ guides: [...guides, second] })
  expect(new Set([380, second.y, third.y]).size).toBe(3)
  expect(find({ angle: 45, guides }).y).toBe(380)
  // Far in, the gap is less than a unit.
  const near = find({ guides, gap: 0.1 })
  expect(Math.abs(near.y - 380)).toBe(1)
})

it('shortens long names on the canvas', () => {
  expect(shortenName('腰線')).toBe('腰線')
  const short = shortenName('𠮷'.repeat(40))
  expect(Array.from(short)).toHaveLength(24)
  expect(short.endsWith('𠮷…')).toBe(true)
})
