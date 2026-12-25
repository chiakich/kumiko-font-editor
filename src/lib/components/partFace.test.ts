import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  findMissingParts,
  listDirectSlots,
} from '@/lib/components/missingParts'
import { measurePartFace } from '@/lib/components/partFace'
import { compositionMap, hu, rect, water } from '@/lib/components/testParts'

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

it('is silent where it was wrong about finished characters', () => {
  const half = [rect('water', 80, -50, 340, 820)]
  const face = measurePartFace([
    ...samplesOf(100, whole),
    ...samplesOf(1, half),
  ])
  expect([...face!.unsureForms]).toEqual(['胡'])
  expect(
    measurePartFace([...samplesOf(100, whole), ...samplesOf(2, half)])
  ).toBeNull()
})
