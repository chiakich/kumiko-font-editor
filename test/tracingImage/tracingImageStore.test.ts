import 'fake-indexeddb/auto'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import {
  cancelAdjusting,
  finishAdjusting,
  getNextOnSheet,
  moveTracingImage,
  openTracingGlyph,
  rememberTracingSheet,
  removeTracingImage,
  setTracingImage,
  startAdjusting,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'
import * as persistence from '@/lib/project/kumikoProjectPersistence'
import { deleteKumikoProject } from '@/lib/project/projectRepository'
import { loadTracingImage } from '@/lib/tracingImage/tracingImagePersistence'
import { useStore } from '@/store'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/tracingImage/pictureFiles', () => ({
  readInk: async () => ({ width: 1, height: 1 }),
}))

const BOX = { x: 10, y: 20, width: 300, height: 400 }
const makeRecord = (text = 'ink') => ({ picture: new Blob([text]), box: BOX })
const shown = () => useTracingImageStore.getState()
const storedBox = async (glyphId: string) =>
  (await loadTracingImage('p', glyphId))?.box ?? null

beforeEach(async () => {
  await openTracingGlyph('p', 'A')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await openTracingGlyph(null, null)
  await deleteKumikoProject('p')
})

it('keeps one picture for each glyph and shows it again later', async () => {
  await setTracingImage(makeRecord())
  await openTracingGlyph('p', 'B')
  expect(shown().record).toBeNull()
  await openTracingGlyph('p', 'A')
  expect(shown().record?.box).toEqual(BOX)
  expect(await shown().record?.picture.text()).toBe('ink')
  expect(shown().picture).not.toBeNull()
})

it('does not show a picture that arrives after the glyph was left', async () => {
  await setTracingImage(makeRecord())
  await openTracingGlyph('p', 'B')
  await Promise.all([openTracingGlyph('p', 'A'), openTracingGlyph('p', 'B')])
  expect(shown().glyphId).toBe('B')
  expect(shown().record).toBeNull()
})

it('saves an adjusted place once it is finished, or puts it back', async () => {
  await setTracingImage(makeRecord())
  moveTracingImage({ ...BOX, x: 99 })
  expect(shown().record?.box).toEqual(BOX)

  startAdjusting()
  moveTracingImage({ ...BOX, x: 50 })
  expect(await storedBox('A')).toEqual(BOX)
  finishAdjusting()
  expect(await storedBox('A')).toEqual({ ...BOX, x: 50 })

  startAdjusting()
  moveTracingImage({ ...BOX, x: 70 })
  cancelAdjusting()
  expect(shown().record?.box.x).toBe(50)
  expect(await storedBox('A')).toEqual({ ...BOX, x: 50 })
})

it('saves the place when the glyph is left while adjusting', async () => {
  await setTracingImage(makeRecord())
  startAdjusting()
  moveTracingImage({ ...BOX, y: 0 })
  await openTracingGlyph('p', 'B')
  expect(shown().adjustedFrom).toBeNull()
  expect(await storedBox('A')).toEqual({ ...BOX, y: 0 })
  expect(await storedBox('B')).toBeNull()
})

it('removes a picture and brings it back, also from another glyph', async () => {
  const create = vi.spyOn(toaster, 'create').mockReturnValue('toast')
  await setTracingImage(makeRecord())
  removeTracingImage()
  expect(shown().record).toBeNull()
  expect(await storedBox('A')).toBeNull()

  await openTracingGlyph('p', 'B')
  const dismiss = vi.spyOn(toaster, 'dismiss').mockReturnValue(undefined)
  await setTracingImage(makeRecord())
  expect(dismiss).not.toHaveBeenCalled()
  await openTracingGlyph('p', 'C')
  create.mock.calls[0][0].action!.onClick()
  expect(shown().record).toBeNull()
  expect(await storedBox('A')).toEqual(BOX)

  await openTracingGlyph('p', 'A')
  await setTracingImage(makeRecord('new'))
  expect(dismiss).toHaveBeenCalledWith('toast')
})

it('goes on with a picture that the full storage refuses', async () => {
  const create = vi.spyOn(toaster, 'create').mockReturnValue('toast')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(persistence, 'saveKumikoUiValue').mockRejectedValue(
    new DOMException('full', 'QuotaExceededError')
  )
  await setTracingImage(makeRecord())
  expect(create).toHaveBeenCalledTimes(1)
  await rememberTracingSheet(new Blob(['sheet']), BOX)
  // The same toast again, not a second one.
  expect(new Set(create.mock.calls.map(([{ id }]) => id))).toEqual(
    new Set(['tracing-not-saved'])
  )
  await openTracingGlyph('p', 'B')
  await openTracingGlyph('p', 'A')
  expect(shown().record?.box).toEqual(BOX)
})

it('offers the next character of the remembered sheet', async () => {
  const boxes = [0, 100, 200].map((x) => ({ x, y: 0, width: 80, height: 80 }))
  await rememberTracingSheet(new Blob(['sheet']), {
    x: 110,
    y: 30,
    width: 50,
    height: 10,
  })
  expect(getNextOnSheet(null, boxes)).toBe(boxes[2])
  expect(getNextOnSheet(new Blob(['other']), boxes)).toBeNull()
  await openTracingGlyph(null, null)
  await openTracingGlyph('p', 'B')
  expect(await shown().sheet?.text()).toBe('sheet')
  expect(getNextOnSheet(null, boxes)).toBeNull()
})

it('follows a renamed glyph, keeps out of the font and goes with the project', async () => {
  const layer = {
    id: 'L',
    name: 'L',
    type: 'master' as const,
    associatedMasterId: 'L',
    paths: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: { width: 1000, lsb: 0, rsb: 0 },
  }
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        unicodes: [],
        activeLayerId: 'L',
        layers: { L: layer },
      },
    },
  })
  useStore.temporal.getState().clear()
  const before = useStore.getState()
  await setTracingImage(makeRecord())
  expect(useStore.getState()).toBe(before)
  expect(useStore.temporal.getState().pastStates).toHaveLength(0)

  useStore.getState().renameGlyph('A', 'C')
  await openTracingGlyph('p', 'C')
  expect(shown().record?.box).toEqual(BOX)
  // Undo gives the old name back.
  expect(await storedBox('A')).toEqual(BOX)

  await deleteKumikoProject('p')
  expect(await storedBox('A')).toBeNull()
  expect(await storedBox('C')).toBeNull()
  useStore.getState().closeProjectState()
})
