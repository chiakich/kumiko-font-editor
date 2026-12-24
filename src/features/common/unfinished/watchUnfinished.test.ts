// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { FontData, PathData } from '@/domain'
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
  fontOf,
  glyphOf,
  hu,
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
const pause = () => new Promise((resolve) => setTimeout(resolve, 30))

const draw = (paths: PathData[], layerId = 'light', id = '湖') => {
  const expectedPaths = store().fontData!.glyphs[id]!.layers![layerId]!.paths
  const removedPathIds = expectedPaths.map((path) => path.id)
  store().replacePathsInGlyphs([
    { glyphId: id, layerId, expectedPaths, removedPathIds, paths },
  ])
}

let projects = 0
const blank = () =>
  fontOf([glyphOf('湖', { light: [] }), glyphOf('胡', { light: [] })])
const save = (id: string, fontData: FontData) =>
  saveProjectDraft({ id, title: 'P', lastModified: 1, fontData })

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

it('says nothing about a character that was not begun here', async () => {
  const font = fontOf([glyphOf('湖', { light: [water] })])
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
  await open(fontOf([glyphOf('湖', { light: [water, hu] })]), id)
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
  await open(fontOf([glyphOf('湖', { light: [water] })]), id)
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
  await open(fontOf([glyphOf('湖', { light: [water] })]), id)
  await expectShown({ 湖: [' 胡'] })
})

it('names the master that lacks it', async () => {
  await open(
    fontOf([glyphOf('湖', { light: [], bold: [] })], ['light', 'bold'])
  )
  draw([water, hu])
  draw([hu], 'bold')
  await pause()
  await expectShown({ 湖: ['bold 氵'] })
})
