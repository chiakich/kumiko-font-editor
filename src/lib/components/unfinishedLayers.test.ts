import { expect, it } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import { listDirectSlots } from '@/lib/components/missingParts'
import {
  compositionMap,
  fontOf,
  glyphOf,
  hu,
  rect,
  water,
} from '@/lib/components/testParts'
import { judgeGlyph } from '@/lib/components/unfinishedLayers'

const judge = (
  before: GlyphData | undefined,
  glyph: GlyphData,
  masterIds = ['light']
) =>
  judgeGlyph({
    before,
    glyph,
    font: fontOf([glyph], masterIds),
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
    glyphOf('司', { light: [mouth] })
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
