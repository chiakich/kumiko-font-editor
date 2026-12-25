import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  findMissingParts,
  keyOfBox,
  listDirectSlots,
  type PartFace,
} from '@/lib/components/missingParts'
import {
  createInkTest,
  joinInkHabits,
  measureSampleInk,
} from '@/lib/components/partInk'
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

it('goes on asking for a part that has too little ink', () => {
  const sampleOf = (...paths: PathData[]) => ({
    character: '湖',
    paths,
    slots,
    frame,
  })
  const finished = measureSampleInk(sampleOf(water, hu), face)
  const habits = joinInkHabits(Array.from({ length: 30 }, () => finished))!
  habits.characters.forEach((ink) => (ink.name = '湘'))
  const find = (...paths: PathData[]) =>
    findMissingParts(
      paths,
      slots,
      frame,
      face,
      undefined,
      createInkTest(sampleOf(...paths), face, habits)
    )?.map(({ form }) => form)
  const stroke = rect('stroke', 340, 600, 920, 830)
  expect(names(water, stroke)).toEqual([])
  expect(find(water, stroke)).toEqual(['胡'])
  expect(find(rect('stroke', 80, 700, 340, 820))).toEqual(['氵', '胡'])
  expect(find(water, rect('most', 340, 200, 920, 830))).toEqual([])
  // The same ink where GlyphWiki does not expect it.
  expect(find(water, rect('low', 340, -200, 920, 420))).toEqual([])
  expect(find(rect('merged', 80, -50, 920, 830))).toBeUndefined()
})

it('compares a part that the font does not have by its strokes, if known', () => {
  const finished = measureSampleInk(
    { character: '湘', paths: [water, hu], slots, frame },
    face
  )
  const habits = joinInkHabits(Array.from({ length: 30 }, () => finished))!
  const lacksInk = createInkTest(
    { character: '湖', paths: [water], frame },
    face,
    habits
  )
  const slot = slots.find(({ form }) => form === '胡')!
  expect(lacksInk({ ...slot, form: '相' })).toBe(true)
  expect(lacksInk({ ...slot, form: '𪜊' })).toBe(false)
})

it('measures ink where the font draws, whatever its metrics say', () => {
  const inkOf = (top: number, offset: number) =>
    measureSampleInk(
      {
        character: '湖',
        paths: [water, hu],
        slots,
        frame: { ...frame, verticalBox: { top, bottom: top - 1000 } },
      },
      { ...face, y: { scale: 1, offset } }
    )
  const { characters, parts } = inkOf(0, -176)
  expect(characters[0]!.ink).toBeCloseTo(inkOf(880, 0).characters[0]!.ink)
  expect(parts[1]!.ink).toBeCloseTo(inkOf(880, 0).parts[1]!.ink)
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
