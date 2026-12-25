import { expect, it } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import { listDirectSlots } from '@/lib/components/missingParts'
import { joinInkHabits, measureSampleInk } from '@/lib/components/partInk'
import {
  compositionMap,
  fontOf,
  glyphOf,
  hu,
  layerOf,
  listFinished,
  rect,
  water,
} from '@/lib/components/testParts'
import { judgeGlyph, type FontHabits } from '@/lib/components/unfinishedLayers'
import { shapeOf } from '@/lib/glyph/beginningMaster'

const face = {
  x: { scale: 1, offset: 0 },
  y: { scale: 1, offset: 0 },
  unsureForms: new Set<string>(),
}
const inks = joinInkHabits(
  listFinished().map(({ id, layers }) =>
    measureSampleInk(
      {
        character: id,
        paths: layers!.light!.paths,
        slots: listDirectSlots(compositionMap, id),
        frame: { advanceWidth: 1000, verticalBox: { top: 880, bottom: -120 } },
      },
      face
    )
  )
)!
const habitsOf = (usual: string[]): FontHabits => ({
  faces: new Map([
    ['light', face],
    ['bold', face],
  ]),
  inks: new Map([
    ['light', inks],
    ['bold', inks],
  ]),
  usualMasters: new Set(usual),
})
const judge = (
  before: GlyphData | undefined,
  glyph: GlyphData,
  masterIds = ['light'],
  habits: FontHabits | null = habitsOf(masterIds)
) =>
  judgeGlyph({
    before,
    habits,
    glyph,
    font: fontOf([glyph], masterIds),
    character: glyph.id,
    slots: listDirectSlots(compositionMap, glyph.id),
  })
const lacking = (
  before: Record<string, PathData[]>,
  after: Record<string, PathData[]>
) =>
  judge(
    glyphOf('湖', before),
    glyphOf('湖', after),
    Object.keys(after)
  ).lacks.map(({ masterId, parts }) => [masterId, ...parts].join(' '))

it('names what a character that was begun here lacks', () => {
  expect(lacking({ light: [] }, { light: [water] })).toEqual([' 胡'])
  expect(lacking({ light: [] }, { light: [water, hu] })).toEqual([])
  expect(lacking({ light: [water, hu] }, { light: [hu] })).toEqual([' 氵'])
})

it('asks for what little is left of a part', () => {
  const stroke = rect('stroke', 340, 600, 920, 830)
  const whole = { light: [water, hu] }
  expect(lacking(whole, { light: [water, stroke] })).toEqual([' 胡'])
  const lighter = rect('lighter', 340, 0, 920, 830)
  expect(lacking(whole, { light: [water, lighter] })).toEqual([])
  // What came like this stays as it is.
  const redrawn = rect('redrawn', 340, 580, 920, 830)
  expect(
    lacking({ light: [water, stroke] }, { light: [water, redrawn] })
  ).toEqual([])
})

it('leaves alone what the font already lacked, or cannot be told', () => {
  const moved = rect('water', 90, -50, 350, 820)
  expect(lacking({ light: [water] }, { light: [moved] })).toEqual([])
  expect(lacking({ light: [water, hu] }, { light: [water, hu] })).toEqual([])
  expect(judge(undefined, glyphOf('湖', { light: [water] })).lacks).toEqual([])
  const merged = rect('merged', 80, -50, 920, 830)
  expect(lacking({ light: [] }, { light: [merged] })).toEqual([])
  expect(lacking({ light: [water, hu] }, { light: [merged] })).toEqual([])
  const outlines = { light: [], bold: [] }
  expect(lacking(outlines, outlines)).toEqual([])
})

it('does not take a part that moved out of its place for a lost one', () => {
  const far = rect('water', 500, 300, 900, 820)
  expect(lacking({ light: [water, hu] }, { light: [far, hu] })).toEqual([])
})

it('does not ask for a single stroke', () => {
  const mouth = rect('mouth', 235, 170, 560, 410)
  const { lacks, begun } = judge(
    glyphOf('司', { light: [] }),
    glyphOf('司', { light: [mouth] }),
    ['light'],
    // The solid parts of the others have more ink than any stroke.
    { ...habitsOf(['light']), inks: new Map() }
  )
  expect(lacks).toEqual([])
  expect(begun).toEqual({ light: 'glyph' })
})

it('tells the masters apart', () => {
  const blank = { light: [], bold: [] }
  const whole = [water, hu]
  expect(lacking(blank, { light: whole, bold: [water] })).toEqual(['bold 胡'])
  expect(lacking(blank, { light: whole, bold: [] })).toEqual(['bold'])
  // Only one master is drawn in this font, which may be on purpose.
  expect(
    lacking({ light: whole, bold: [] }, { light: [...whole], bold: [] })
  ).toEqual([])
  expect(
    lacking({ light: whole, bold: whole }, { light: whole, bold: [hu] })
  ).toEqual(['bold 氵'])
})

it('asks for a master only where the font has it drawn as a rule', () => {
  const blank = glyphOf('湖', { light: [], bold: [] })
  const glyph = glyphOf('湖', { light: [water, hu], bold: [] })
  const masters = ['light', 'bold']
  expect(judge(blank, glyph, masters, habitsOf(['light'])).lacks).toEqual([])
  expect(judge(blank, glyph, masters, null).lacks).toEqual([])
  expect(judge(blank, glyph, masters).lacks).toHaveLength(1)
})

it('knows a master that the character has no layer for', () => {
  const added = glyphOf('湖', { light: [] })
  const glyph = glyphOf('湖', { light: [water, hu] })
  const masters = ['light', 'bold']
  const { begun, lacks } = judge(added, glyph, masters)
  expect(begun).toEqual({ bold: 'glyph' })
  expect(lacks).toEqual([{ layerId: 'bold', masterId: 'bold', parts: [] }])
  // It came like this, so it can be on purpose.
  const moved = glyphOf('湖', { light: [hu, water] })
  expect(judge(glyph, moved, masters).lacks).toEqual([])
})

it('takes only what was copied here for a copy, until it is changed', () => {
  const whole = [water, hu]
  const light = [water, rect('hu', 340, 0, 900, 830)]
  const copies = {
    bold: { of: 'light', shapes: [shapeOf(layerOf('', whole))] },
  }
  const judgeBold = (
    layers: Record<string, PathData[]>,
    known: Pick<Parameters<typeof judgeGlyph>[0], 'begun' | 'copies'>
  ) => {
    const glyph = glyphOf('湖', layers)
    return judgeGlyph({
      ...known,
      before: glyphOf('湖', { light: whole }),
      glyph,
      font: fontOf([glyph], ['light', 'bold']),
      character: '湖',
      slots: listDirectSlots(compositionMap, '湖'),
      habits: habitsOf(['light', 'bold']),
    }).lacks
  }
  const isCopy = [
    { layerId: 'bold', masterId: 'bold', parts: [], copyOf: 'light' },
  ]
  expect(judgeBold({ light: whole, bold: whole }, { copies })).toEqual(isCopy)
  // Work on the original does not draw the copy.
  expect(judgeBold({ light, bold: whole }, { copies })).toEqual(isCopy)
  expect(judgeBold({ light: whole, bold: light }, { copies })).toEqual([])
  // Cleared and brought back, with masters that are meant to be alike.
  const begun = { light: 'glyph', bold: 'glyph' } as const
  expect(judgeBold({ light: whole, bold: whole }, { begun })).toEqual([])
})

it('takes a copy that arrives with outlines for no beginning', () => {
  const copy = glyphOf('湖', { light: [water], bold: [] })
  expect(judge(undefined, copy, ['light', 'bold'])).toMatchObject({
    begun: {},
    lacks: [],
  })
})

it('forgets that a layer was cleared once an undo brings it back', () => {
  const glyph = glyphOf('湖', { light: [water] })
  const font = fontOf([glyph])
  const slots = listDirectSlots(compositionMap, '湖')
  const habits = habitsOf(['light'])
  const begun = { light: 'glyph' } as const
  const input = { glyph, character: '湖', font, slots, habits, begun }
  expect(judgeGlyph({ ...input, before: glyph }).begun).toEqual({})
  const before = glyphOf('湖', { light: [hu] })
  expect(judgeGlyph({ ...input, before }).lacks).toHaveLength(1)
})
