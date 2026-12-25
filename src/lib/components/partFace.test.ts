import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  findMissingParts,
  listDirectSlots,
} from '@/lib/components/missingParts'
import { measurePartFace } from '@/lib/components/partFace'
import { compositionMap, hu, water } from '@/lib/components/testParts'

const slots = listDirectSlots(compositionMap, '湖')
const frame = {
  advanceWidth: 1000,
  verticalBox: { top: 880, bottom: -120 },
}
const samplesOf = (count: number, paths: PathData[]) =>
  Array.from({ length: count }, () => ({ paths, slots, frame }))
const shrink = (path: PathData) => ({
  ...path,
  nodes: path.nodes.map((node) => ({
    ...node,
    x: 500 + (node.x - 500) * 0.7,
    y: 100 + (node.y - 380) * 0.5,
  })),
})
const whole = [water, hu]

it('learns from the finished characters where a font draws the parts', () => {
  const small = whole.map(shrink)
  const face = measurePartFace(samplesOf(100, small))
  const find = (paths: PathData[]) =>
    findMissingParts(paths, slots, frame, face)?.map(({ form }) => form)
  expect(find(small)).toEqual([])
  expect(find(small.slice(0, 1))).toEqual(['胡'])
  expect(measurePartFace(samplesOf(99, small))).toBeNull()
})

const parted = (count: number, paths: PathData[]) =>
  measurePartFace([
    ...samplesOf(600 - count, whole),
    ...samplesOf(count, paths),
  ])

it('is not put off by the half-drawn characters of others', () => {
  expect(parted(2, [water])?.unsureForms).toEqual(new Set())
  // The same part in several characters is a habit of the font.
  expect(parted(3, [water])?.unsureForms).toEqual(new Set(['胡']))
  expect(parted(12, [water])).not.toBeNull()
})

it('is silent where it is often wrong about finished characters', () => {
  expect(parted(13, [water])).toBeNull()
})
