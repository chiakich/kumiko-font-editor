// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import type { FontData } from '@/domain'
import { createFontTransfer } from '@/features/common/qualityCheck/wholeFont'
import { fontOf, glyphOf, rect } from '@/lib/components/testParts'
import type { ProjectDraft } from '@/lib/project/projectRepository'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometries,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { applyGlyphTransfer } from '@/lib/qualityCheck/glyphTransfer'
import type { ResolvedGlyph } from '@/lib/qualityCheck/resolvedGlyph'
import { useStore } from '@/store'

const store = () => useStore.getState()
const characters = Array.from({ length: 120 }, (_, index) =>
  String.fromCodePoint(0x4e00 + index)
)
const [first, second, third] = characters as [string, string, string]
const box = (size: number) => [rect('a', 0, 0, size, size)]

const openSaved = async (id: string, fontData: FontData) => {
  const draft = { id, title: id, lastModified: 1, fontData } as ProjectDraft
  await saveProjectDraft(draft)
  const saved = await loadProjectDraftMetadata(id)
  store().loadProjectState(id, id, saved!.fontData!)
}
const openFont = (id = 'P') =>
  openSaved(id, fontOf(characters.map((c) => glyphOf(c, { light: box(900) }))))

const createWorkerSide = () => {
  const takeChanges = createFontTransfer()
  const held: Record<string, ResolvedGlyph> = {}
  const sync = async (fontData = store().fontData!) => {
    const sent: string[] = []
    for await (const chunk of takeChanges(fontData)) {
      applyGlyphTransfer(held, chunk)
      sent.push(...chunk.glyphs.map(({ id }) => id))
    }
    return sent
  }
  const sizeOf = (id: string) => held[id]!.paths[0]!.nodes[2]!.x
  return { held, sync, sizeOf, takeChanges }
}
const load = async (ids: string[], id = 'P') =>
  store().hydrateGlyphGeometry(await loadProjectGlyphGeometries(id, ids), {
    geometryOnly: true,
  })
const evict = (ids: string[]) =>
  useStore.setState((state) => {
    for (const id of ids) delete state.fontData!.glyphs[id]!.layers
  })
const resize = (glyphId: string, size: number) =>
  store().replacePathsInGlyphs([
    {
      glyphId,
      layerId: 'light',
      expectedPaths: store().fontData!.glyphs[glyphId]!.layers!.light!.paths,
      removedPathIds: ['a'],
      paths: box(size),
    },
  ])

afterEach(() => vi.restoreAllMocks())

it('sends the whole font once, though none of it is in memory', async () => {
  await openFont()
  const worker = createWorkerSide()
  expect(await worker.sync()).toEqual(characters)
  expect(Object.keys(worker.held)).toEqual(characters)
  expect(store().fontData!.glyphs[first]!.layers).toBeUndefined()
  expect(await worker.sync()).toEqual([])
})

it('sends a glyph again after an edit, also when it is let go of', async () => {
  await openFont()
  const worker = createWorkerSide()
  await worker.sync()
  await load([first, second])
  resize(first, 500)
  await worker.sync()
  expect([worker.sizeOf(first), worker.sizeOf(second)]).toEqual([500, 900])
  expect(await worker.sync()).toEqual([])

  // Saved, then let go of: what the worker has is still right.
  evict([first, second])
  expect(await worker.sync()).toEqual([])
  expect(worker.sizeOf(first)).toBe(500)
})

it('reads an edit from the disk that it did not see in memory', async () => {
  await openFont()
  const worker = createWorkerSide()
  await load([first])
  const before = store().fontData!
  resize(first, 500)
  // The analysis runs on a font from a moment ago.
  await worker.sync(before)
  expect(worker.sizeOf(first)).toBe(900)

  const [saved] = await loadProjectGlyphGeometries('P', [first])
  await saveProjectDraft({
    id: 'P',
    title: 'P',
    lastModified: 2,
    fontData: fontOf([
      { ...saved!, layers: store().fontData!.glyphs[first]!.layers },
    ]),
  } as ProjectDraft)
  evict([first])
  expect(await worker.sync()).toEqual([first])
  expect(worker.sizeOf(first)).toBe(500)
})

it('follows glyphs that are gone and projects that are opened', async () => {
  await openFont()
  const worker = createWorkerSide()
  await worker.sync()
  store().deleteGlyphs([third])
  expect(await worker.sync()).toEqual([])
  expect(worker.held[third]).toBeUndefined()

  await openSaved('Q', fontOf([glyphOf(first, { light: box(300) })]))
  expect(await worker.sync()).toEqual([first])
  expect(Object.keys(worker.held)).toEqual([first])
  expect(worker.sizeOf(first)).toBe(300)
})

it('goes back to the first master once a glyph is let go of', async () => {
  const masters = { light: box(900), bold: box(700) }
  await openSaved('M', fontOf([glyphOf(first, masters)], ['light', 'bold']))
  const worker = createWorkerSide()
  await load([first], 'M')
  store().setActiveMasterId('bold')
  await worker.sync()
  expect(worker.sizeOf(first)).toBe(700)
  evict([first])
  await worker.sync()
  expect(worker.sizeOf(first)).toBe(900)
})

it('sends a chunk again that the worker never took', async () => {
  await openFont()
  const worker = createWorkerSide()
  const failing = async () => {
    for await (const chunk of worker.takeChanges(store().fontData!)) {
      throw new Error(`cannot copy ${chunk.glyphs.length}`)
    }
  }
  await expect(failing()).rejects.toThrow('cannot copy 100')
  expect(await worker.sync()).toEqual(characters)
})
