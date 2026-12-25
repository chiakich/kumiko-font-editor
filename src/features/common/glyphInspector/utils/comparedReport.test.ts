import { beforeEach, expect, it } from 'vitest'
import {
  isProjectEditedSince,
  listGlyphsEditedSince,
  readComparisonStart,
} from '@/features/common/glyphInspector/utils/comparedReport'
import { useStore } from '@/store'
import { markGlyphsDirty, markProjectDirty } from '@/store/dirtyState'

const store = () => useStore.getState()
const finishSaving = () =>
  useStore.setState((state) => {
    state.dirtyGlyphIds = []
    state.persistenceQueue.projectQueued = false
  })

beforeEach(() => {
  useStore.setState({
    projectId: 'p',
    glyphEditTimes: {},
    projectEditTimes: {},
    localDeletedGlyphIds: [],
  })
  finishSaving()
})

it('finds the glyphs edited again after they were compared', () => {
  useStore.setState({ glyphEditTimes: { A: 10, B: 20 } })
  const start = readComparisonStart(store(), 15)
  const edited = () => listGlyphsEditedSince(start, store(), ['A', 'B', 'C'])
  expect(edited()).toEqual(['B'])
  useStore.setState({ localDeletedGlyphIds: ['C'] })
  expect(edited()).toEqual(['B', 'C'])
})

it('does not take unsaved changes for compared ones', () => {
  useStore.setState((state) => {
    markGlyphsDirty(state, ['A'])
    markProjectDirty(state)
  })
  const later = Date.now() + 1000
  const unsaved = readComparisonStart(store(), later)
  expect(listGlyphsEditedSince(unsaved, store(), ['A'])).toEqual(['A'])
  expect(isProjectEditedSince(unsaved)).toBe(true)

  finishSaving()
  const saved = readComparisonStart(store(), later)
  expect(listGlyphsEditedSince(saved, store(), ['A'])).toEqual([])
  expect(isProjectEditedSince(saved, store().projectEditTimes.p)).toBe(false)
  expect(isProjectEditedSince(saved, later)).toBe(true)
})
