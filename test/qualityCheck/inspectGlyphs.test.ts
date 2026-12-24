// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { inspectGlyphs } from '@/features/common/qualityCheck/inspectGlyphs'
import { fontOf, glyphOf, rect } from '@/lib/components/testParts'
import {
  loadProjectDraftMetadata,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { useStore } from '@/store'

const store = () => useStore.getState()
const open = (id: string): PathData => ({
  ...rect(id, 0, 0, 100, 100),
  closed: false,
})
const characters = Array.from({ length: 250 }, (_, index) =>
  String.fromCodePoint(0x4e00 + index)
)

it('looks at every glyph, though none of them is in memory', async () => {
  const fontData = fontOf(
    characters.map((character, index) =>
      glyphOf(character, {
        light: [index === 249 ? open('a') : rect('a', 0, 0, 900, 900)],
      })
    )
  )
  await saveProjectDraft({ id: 'P', title: 'P', lastModified: 1, fontData })
  const draft = await loadProjectDraftMetadata('P')
  store().loadProjectState('P', 'P', draft!.fontData!)
  const inspect = async () => {
    const progress: number[] = []
    const found = await inspectGlyphs(store().fontData!, characters, {
      onProgress: (count) => progress.push(count),
    })
    return {
      progress,
      ids: found!.map(({ glyphId }) => glyphId),
      open: found!
        .filter(({ openPathIds }) => openPathIds.length > 0)
        .map(({ glyphId }) => glyphId),
    }
  }

  expect(await inspect()).toEqual({
    progress: [100, 200, 250],
    ids: characters,
    open: [characters[249]],
  })
  expect(store().fontData!.glyphs[characters[0]!]!.layers).toBeUndefined()

  // Only what was edited since is read again.
  const id = characters[3]!
  store().hydrateGlyphGeometry([glyphOf(id, { light: [] })])
  store().updateGlyphMetrics(id, { width: 0 })
  store().replacePathsInGlyphs([
    {
      glyphId: id,
      layerId: 'light',
      expectedPaths: [],
      removedPathIds: [],
      paths: [open('b')],
    },
  ])
  const again = await inspect()
  expect(again.progress).toEqual([])
  expect(again.open).toEqual([id, characters[249]])
})

it('stops when it is not wanted any more', async () => {
  expect(
    await inspectGlyphs(store().fontData!, characters, {
      isCancelled: () => true,
    })
  ).toBeNull()
})

it('goes on past a glyph that cannot be checked', async () => {
  const fontData = fontOf(
    ['甲', '乙'].map((character) =>
      glyphOf(character, { light: [rect('a', 0, 0, 900, 900)] })
    )
  )
  // As a damaged file could have it.
  fontData.glyphs['甲']!.layers!.light!.paths = [null!]
  store().loadProjectState('Q', 'Q', fontData)
  const found = await inspectGlyphs(store().fontData!, ['甲', '乙'])
  expect(found!.map(({ glyphId }) => glyphId)).toEqual(['乙'])
})
