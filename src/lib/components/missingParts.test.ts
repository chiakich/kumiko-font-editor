import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  findMissingParts,
  keyOfBox,
  listDirectSlots,
  type PartFace,
} from '@/lib/components/missingParts'
import { findPartSlots } from '@/lib/components/radicalForms'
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

const face: PartFace = {
  x: { scale: 1, offset: 0 },
  y: { scale: 1, offset: 0 },
  unsureForms: new Set(),
}

const water = rect('water', 80, -50, 340, 820)
const hu = rect('hu', 340, -60, 920, 830)
const slots = listDirectSlots(compositionMap, '湖')
const names = (...paths: PathData[]) =>
  findMissingParts(paths, slots, frame, face)?.map(({ form }) => form)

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
  expect(findMissingParts([water], [], frame, face)).toBeNull()
})

it('knows a part that was put in, wherever it is now', () => {
  const moved = rect('water', 500, 300, 900, 820)
  const placed = new Map([[keyOfBox(slots[0]!.box), ['water']]])
  expect(
    findMissingParts([moved], slots, frame, null, placed)?.map(
      ({ form }) => form
    )
  ).toEqual(['胡'])
  // It was deleted since.
  expect(
    findMissingParts([hu], slots, frame, face, placed)?.map(({ form }) => form)
  ).toEqual(['氵'])
})

it('asks for the rest where only a smaller part was put in', () => {
  const [, huSlot] = slots
  const [guSlot, moonSlot] = huSlot!.inner
  expect([guSlot!.form, moonSlot!.form]).toEqual(['古', '月'])
  // The same places as those that the smaller parts are put into.
  expect(
    findPartSlots(compositionMap, '湖', (part) => (part === '古' ? part : null))
  ).toEqual([guSlot])

  const gu = rect('gu', 340, -60, 620, 830)
  const placed = new Map([
    [keyOfBox(slots[0]!.box), ['water']],
    [keyOfBox(guSlot!.box), ['gu']],
  ])
  const find = (...paths: PathData[]) =>
    findMissingParts(paths, slots, frame, face, placed)?.map(({ form }) => form)
  expect(find(water, gu)).toEqual(['月'])
  expect(find(water, gu, rect('moon', 640, -60, 920, 830))).toEqual([])
  expect(find(water)).toEqual(['胡'])
})

it('says only what is certain while the font is not known', () => {
  expect(findMissingParts([water], slots, frame, null)).toBeNull()
  expect(findMissingParts([], slots, frame, null)).toHaveLength(2)
})

it('looks for a part where this font draws it', () => {
  // A small face low in the em, like that of a clerical script.
  const small = [rect('water', 250, 0, 450, 400), rect('hu', 460, 0, 750, 400)]
  const fitted: PartFace = {
    x: { scale: 0.58, offset: 42 },
    y: { scale: 0.44, offset: 92 },
    unsureForms: new Set(),
  }
  const find = (paths: PathData[], face: PartFace) =>
    findMissingParts(paths, slots, frame, face)?.map(({ form }) => form)
  expect(find(small, fitted)).toEqual([])
  expect(find(small.slice(0, 1), fitted)).toEqual(['胡'])
  expect(
    find(small.slice(0, 1), { ...fitted, unsureForms: new Set('胡') })
  ).toBeUndefined()
})
