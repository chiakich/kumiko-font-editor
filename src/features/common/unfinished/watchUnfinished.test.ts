// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { FontData, GlyphData, PathData } from '@/domain'
import { beginMaster } from '@/features/common/unfinished/masterCopies'
import {
  readPlacedParts,
  writePlacedParts,
} from '@/features/common/unfinished/placedParts'
import {
  getUnfinished,
  loadBegunGlyphs,
  setFinished,
} from '@/features/common/unfinished/unfinishedStore'
import { watchUnfinished } from '@/features/common/unfinished/watchUnfinished'
import { keyOfBox, listDirectSlots } from '@/lib/components/missingParts'
import {
  compositionLines,
  compositionMap,
  finishedCharacters,
  fontOf,
  glyphOf,
  hu,
  listFinished,
  rect,
  water,
} from '@/lib/components/testParts'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

const store = () => useStore.getState()
const shown = () =>
  Object.fromEntries(
    [...getUnfinished()].map(([id, lacks]) => [
      id,
      lacks.map(({ masterId, parts }) => [masterId, ...parts].join(' ')),
    ])
  )
const expectShown = (expected: Record<string, string[]>) =>
  vi.waitFor(() => expect(shown()).toEqual(expected))
const expectCopy = () =>
  vi.waitFor(() =>
    expect(getUnfinished().get('湖')?.[0]).toMatchObject({ copyOf: 'light' })
  )
const pause = () => new Promise((resolve) => setTimeout(resolve, 30))

const draw = (paths: PathData[], layerId = 'light', id = '湖') => {
  const expectedPaths = store().fontData!.glyphs[id]!.layers![layerId]!.paths
  const removedPathIds = expectedPaths.map((path) => path.id)
  store().replacePathsInGlyphs([
    { glyphId: id, layerId, expectedPaths, removedPathIds, paths },
  ])
}

const whole = [water, hu]
let projects = 0
const fontWith = (...glyphs: GlyphData[]) =>
  fontOf([...glyphs, ...listFinished()])
const blank = () =>
  fontWith(glyphOf('湖', { light: [] }), glyphOf('胡', { light: [] }))
// The finished ones stay in memory, and saving them takes a second.
const save = (id: string, fontData: FontData) => {
  const glyphs = Object.fromEntries(
    Object.entries(fontData.glyphs).filter(
      ([id]) => !finishedCharacters.includes(id)
    )
  )
  const glyphOrder = Object.keys(glyphs)
  return saveProjectDraft({
    id,
    title: 'P',
    lastModified: 1,
    fontData: { ...fontData, glyphs, glyphOrder },
  })
}

vi.stubGlobal('fetch', async () => new Response(compositionLines.join('\n')))

let stop: () => void
beforeEach(() => {
  stop = watchUnfinished(0)
})
afterEach(() => {
  stop()
  store().closeProjectState()
})

const open = async (
  fontData: FontData,
  id = `unfinished-${(projects += 1)}`
) => {
  await save(id, fontData)
  store().loadProjectState(id, 'P', structuredClone(fontData))
  store().setActiveMasterId('light')
  await pause()
  return id
}

it('follows a character from its first part to its last, and back', async () => {
  await open(blank())
  draw([water])
  await pause()
  await expectShown({ 湖: [' 胡'] })
  draw([water, hu])
  await pause()
  await expectShown({})
  useStore.temporal.getState().undo()
  await pause()
  await expectShown({ 湖: [' 胡'] })
  useStore.temporal.getState().undo()
  await pause()
  await expectShown({})
})

it('keeps asking for a part while it is drawn stroke by stroke', async () => {
  const id = await open(blank())
  const stroke = rect('stroke', 340, 600, 920, 830)
  draw([water, stroke])
  await expectShown({ 湖: [' 胡'] })
  const begun = store().fontData!
  draw([water, stroke, rect('rest', 340, 0, 920, 590)])
  await expectShown({})
  useStore.temporal.getState().undo()
  await expectShown({ 湖: [' 胡'] })
  await open(begun, id)
  await expectShown({ 湖: [' 胡'] })
})

it('says nothing about a character that was not begun here', async () => {
  const font = fontWith(glyphOf('湖', { light: [water] }))
  await open(font)
  draw([rect('water', 90, -50, 350, 820)])
  store().addGlyphs([{ id: '胡', name: '胡', unicode: '80E1' }])
  await pause()
  await expectShown({})
})

it('knows after a reload what is lacking, and what was put in', async () => {
  const id = await open(blank())
  const [slot] = listDirectSlots(compositionMap, '湖')
  draw([rect('water', 500, 300, 900, 820)])
  const drawn = store().fontData!
  const [far] = drawn.glyphs.湖!.layers!.light!.paths
  writePlacedParts(
    [id, '湖', 'light'],
    new Map([[keyOfBox(slot!.box), { form: '氵', pathIds: [far!.id] }]])
  )
  await pause()
  await expectShown({ 湖: [' 胡'] })

  writePlacedParts([id, '湖', 'light'], new Map())
  await open(drawn, id)
  await expectShown({ 湖: [' 胡'] })
  await open(fontWith(glyphOf('湖', { light: [water, hu] })), id)
  // It came with a pull. The version without it still lacks it.
  await expectShown({})
  await open(drawn, id)
  await expectShown({ 湖: [' 胡'] })
})

it('puts the parts back that were put in before the reload', async () => {
  const id = await open(blank())
  const { saveKumikoUiValue } =
    await import('@/lib/project/kumikoProjectPersistence')
  const parts = { box: { form: '氵', pathIds: ['water'] } }
  await saveKumikoUiValue(id, 'begunGlyphs', {
    湖: { begun: { light: 'glyph' }, placed: { light: parts } },
  })
  await open(blank(), id)
  expect(readPlacedParts(id, '湖', 'light')?.get('box')).toEqual(parts.box)
})

it('never asks again once someone said that it is finished', async () => {
  const id = await open(blank())
  draw([water])
  await pause()
  setFinished(['湖'], true)
  await expectShown({})
  draw([rect('water', 80, -40, 340, 820)])
  await pause()
  await expectShown({})
  expect((await loadBegunGlyphs(id))?.湖).toMatchObject({ isFinished: true })
  await open(fontWith(glyphOf('湖', { light: [water] })), id)
  await expectShown({})
  setFinished(['湖'], false)
  await expectShown({ 湖: [' 胡'] })
})

it('follows a character to its new name', async () => {
  await open(blank())
  draw([water])
  await pause()
  store().renameGlyph('湖', 'uni6E56')
  await pause()
  await vi.waitFor(() => expect(shown()).toMatchObject({ uni6E56: [' 胡'] }))
})

it('does not lose the last edit when another version is opened', async () => {
  const id = await open(blank())
  draw([water])
  await open(fontWith(glyphOf('湖', { light: [water] })), id)
  await expectShown({ 湖: [' 胡'] })
})

it('names the master that lacks it', async () => {
  await open(
    fontOf(
      [
        glyphOf('湖', { light: [], bold: [] }),
        ...listFinished({ light: whole, bold: whole }),
      ],
      ['light', 'bold']
    )
  )
  draw([water, hu])
  draw([hu], 'bold')
  await pause()
  await expectShown({ 湖: ['bold 氵'] })
})

it('asks for the other master of a character that was added', async () => {
  const finished = listFinished({ light: whole, bold: whole })
  await open(fontOf(finished.slice(0, 12), ['light', 'bold']))
  store().addGlyphs([{ id: '湖', name: '湖', unicode: '6E56' }])
  await pause()
  draw(whole)
  await expectShown({ 湖: ['bold'] })
  beginMaster('湖', 'bold')
  await expectCopy()
  draw([water, rect('hu', 340, 0, 930, 830)], 'bold')
  await expectShown({})
  useStore.temporal.getState().undo()
  await expectShown({ 湖: ['bold'] })
  useStore.temporal.getState().undo()
  await vi.waitFor(() =>
    expect(getUnfinished().get('湖')?.[0]?.copyOf).toBeUndefined()
  )
  await expectShown({ 湖: ['bold'] })
})

const imported = (light: PathData[], bold?: PathData[]) =>
  fontOf(
    [
      glyphOf('湖', bold ? { light, bold } : { light }),
      ...listFinished({ light: whole, bold: whole }).slice(0, 12),
    ],
    ['light', 'bold']
  )

it('says nothing about masters that came alike, cleared or not', async () => {
  await open(imported(whole, whole))
  store().deleteSelectedNodes(
    '湖',
    whole.flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
  )
  expect(store().fontData!.glyphs.湖!.layers!.bold!.paths).toEqual([])
  await pause()
  useStore.temporal.getState().undo()
  await pause()
  await pause()
  expect(shown()).toEqual({})
})

it('remembers a copy through undo, redo and a reload', async () => {
  const id = await open(imported(whole))
  beginMaster('湖', 'bold')
  await expectCopy()
  const copied = store().fontData!
  useStore.temporal.getState().undo()
  await expectShown({})
  useStore.temporal.getState().redo()
  await expectCopy()
  await open(copied, id)
  await expectCopy()
  draw([water, rect('hu', 340, 0, 930, 830)], 'bold')
  await expectShown({})
})

it('does not take what follows from another master for drawn', async () => {
  await open(imported(whole))
  beginMaster('湖', 'bold')
  store().setActiveMasterId('light')
  store().updateNodePosition('湖', 'hu', 'hu1', { x: 900, y: -60 })
  store().deleteSelectedNodes('湖', ['hu:hu2'])
  const { bold } = store().fontData!.glyphs.湖!.layers!
  expect(bold!.paths[1]!.nodes).toHaveLength(3)
  await pause()
  await expectCopy()
  useStore.temporal.getState().undo()
  await pause()
  await expectCopy()
  store().setActiveMasterId('bold')
  store().updateNodePosition('湖', 'hu', 'hu1', { x: 950, y: -60 })
  await expectShown({})
})

it('learns from what is called finished that a master is optional', async () => {
  const finished = listFinished({ light: whole, bold: whole }).slice(0, 12)
  const added = ['湖', ...finishedCharacters.slice(20, 23)]
  await open(fontOf(finished, ['light', 'bold']))
  store().addGlyphs(
    added.map((id) => ({
      id,
      name: id,
      unicode: id.codePointAt(0)!.toString(16).toUpperCase(),
    }))
  )
  await pause()
  for (const id of added.slice(1)) draw(whole, 'light', id)
  await vi.waitFor(() => expect(getUnfinished().size).toBe(3))
  setFinished(added.slice(1), true)
  draw(whole)
  await expectShown({ 湖: ['bold'] })
  // The font is measured again when there is time for it.
  await expectShown({})
})

it('says nothing about finished characters that are renamed or copied', async () => {
  // The font has nothing in this master yet.
  const glyphs = listFinished({ light: whole, bold: [] })
  await open(fontOf(glyphs, ['light', 'bold']))
  const [first, second, third] = glyphs.map(({ id }) => id)
  store().renameGlyph(first!, 'renamed')
  await pause()
  store().deleteGlyphs([second!])
  await pause()
  useStore.temporal.getState().undo()
  await pause()
  store().pasteGlyphCopies([store().fontData!.glyphs[third!]!])
  await pause()
  store().addGlyphs([{ id: '湖', name: '湖', unicode: '6E56' }])
  await pause()
  draw(whole)
  await pause()
  await pause()
  expect(shown()).toEqual({})
})

it('leaves a character without a part alone after it was cleared', async () => {
  await open(fontWith(glyphOf('湖', { light: [water] })))
  draw([])
  await pause()
  useStore.temporal.getState().undo()
  await pause()
  await pause()
  expect(shown()).toEqual({})
})

it('keeps what was called finished in another tab', async () => {
  const id = await open(blank())
  draw([water])
  await expectShown({ 湖: [' 胡'] })
  const { saveKumikoUiValue } =
    await import('@/lib/project/kumikoProjectPersistence')
  await pause()
  const stored = (await loadBegunGlyphs(id))!
  await saveKumikoUiValue(id, 'begunGlyphs', {
    ...stored,
    湖: { ...stored.湖, isFinished: true },
  })
  draw([rect('water', 80, -40, 340, 820)])
  await expectShown({})
  expect((await loadBegunGlyphs(id))?.湖).toMatchObject({ isFinished: true })
})

it('looks at the font again once it has enough finished characters', async () => {
  const late = finishedCharacters.slice(98, 100)
  await open(
    fontOf([
      ...listFinished().slice(0, 98),
      ...['湖', ...late].map((id) => glyphOf(id, { light: [] })),
    ])
  )
  draw([water])
  await pause()
  await pause()
  expect(shown()).toEqual({})
  for (const id of late) draw(whole, 'light', id)
  await expectShown({ 湖: [' 胡'] })
})
