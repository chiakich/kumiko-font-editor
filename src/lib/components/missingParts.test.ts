import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  findMissingParts,
  keyOfBox,
  listDirectSlots,
} from '@/lib/components/missingParts'
import { parseCompositionLine } from '@/lib/glyph/glyphwikiComposition'

const compositionMap = new Map(
  [
    '湖\t氵:14,12,70,188:01\t胡:66,10,186,190:01',
    '胡\t古:10,10,100,190:01\t月:105,10,190,190:01',
  ].map((line) => {
    const { target, parts } = parseCompositionLine(line)!
    return [target, parts] as const
  })
)
const frame = {
  advanceWidth: 1000,
  verticalBox: { top: 880, bottom: -120 },
} as const

const rect = (id: string, x1: number, y1: number, x2: number, y2: number) =>
  ({
    id,
    closed: true,
    nodes: [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ].map(([x, y], index) => ({
      id: `${id}${index}`,
      x: x!,
      y: y!,
      kind: 'oncurve',
      segmentType: 'line',
    })),
  }) as PathData

const water = rect('water', 80, -50, 340, 820)
const hu = rect('hu', 340, -60, 920, 830)
const slots = listDirectSlots(compositionMap, '湖')
const names = (...paths: PathData[]) =>
  findMissingParts(paths, slots, frame)?.map(({ form }) => form)

it('lists the parts of the character, not the parts of these', () => {
  expect(slots.map(({ form }) => form)).toEqual(['氵', '胡'])
})

it('finds what is not drawn', () => {
  expect(names()).toEqual(['氵', '胡'])
  expect(names(water)).toEqual(['胡'])
  expect(names(hu)).toEqual(['氵'])
  expect(names(water, hu)).toEqual([])
})

it('claims nothing where the parts cannot be told apart', () => {
  expect(names(rect('merged', 80, -50, 920, 830))).toBeUndefined()
  expect(findMissingParts([water], [], frame)).toBeNull()
})

it('knows a part that was put in, wherever it is now', () => {
  const moved = rect('water', 500, 300, 900, 820)
  const placed = new Map([[keyOfBox(slots[0]!.box), ['water']]])
  expect(
    findMissingParts([moved], slots, frame, placed)?.map(({ form }) => form)
  ).toEqual(['胡'])
  // It was deleted since.
  expect(
    findMissingParts([hu], slots, frame, placed)?.map(({ form }) => form)
  ).toEqual(['氵'])
})
