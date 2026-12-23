import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { useStore } from '@/store'

const glyph = (id: string): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'light',
  layers: {
    light: {
      id: 'light',
      name: 'Light',
      type: 'master',
      associatedMasterId: 'light',
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
})
const ME = { author: '小明', login: 'ming' }
const PLACE = { x: 10.4, y: 20.6, masterId: 'light' }
const store = () => useStore.getState()
const history = () => useStore.temporal.getState()
const comments = (id = 'A') => store().fontData!.glyphs[id]!.comments
const first = () => comments()![0]!

beforeEach(() => {
  store().loadProjectState('p', 'P', {
    glyphOrder: ['A', 'B'],
    glyphs: { A: glyph('A'), B: glyph('B') },
  })
  history().clear()
})
afterEach(() => store().closeProjectState())

const isOneStep = (act: () => void) => {
  const before = store().fontData!.glyphs
  const steps = history().pastStates.length
  act()
  const after = store().fontData!.glyphs
  expect(history().pastStates.length).toBe(steps + 1)
  history().undo()
  expect(store().fontData!.glyphs).toEqual(before)
  history().redo()
  expect(store().fontData!.glyphs).toEqual(after)
}

it('makes one undo step of each change to a comment', () => {
  isOneStep(() => store().addComment('A', PLACE, ' 太細 \u0007', ME))
  expect(first()).toMatchObject({
    x: 10,
    y: 21,
    masterId: 'light',
    text: '太細',
    ...ME,
  })
  expect(Date.parse(first().created!)).not.toBeNaN()
  const { id } = first()

  isOneStep(() => store().addCommentReply('A', id, '好', ME))
  const reply = first().replies![0]!
  expect(reply.id).not.toBe(id)
  isOneStep(() => store().editCommentText('A', id, id, '太粗'))
  isOneStep(() => store().editCommentText('A', id, reply.id, '好的'))
  expect(first()).toMatchObject({ text: '太粗', replies: [{ text: '好的' }] })
  expect(first().edited).toBeDefined()

  isOneStep(() => store().setCommentDone('A', id, true, ME, '改好了'))
  expect(first()).toMatchObject({ done: true, doneBy: '小明' })
  expect(first().replies!.map(({ text }) => text)).toEqual(['好的', '改好了'])
  isOneStep(() => store().setCommentDone('A', id, false, null))
  expect(first().done).toBe(false)
  expect(first().doneBy).toBeUndefined()

  isOneStep(() => store().deleteCommentReply('A', id, reply.id))
  expect(first().replies).toHaveLength(1)
  isOneStep(() => store().deleteComment('A', id))
  expect(comments()).toBeUndefined()
})

it('saves only the glyph that the comment is on', () => {
  store().addComment('A', PLACE, '太細', ME)
  expect(store().dirtyGlyphIds).toEqual(['A'])
  expect(store().localDirtyGlyphIds).toEqual(['A'])
  expect(comments('B')).toBeUndefined()
})

it('leaves the font alone when there is nothing to change', () => {
  store().addComment('A', PLACE, ' \n ', ME)
  store().addComment('gone', PLACE, '太細', ME)
  expect(comments()).toBeUndefined()
  store().addComment('A', PLACE, '太細', ME)
  const { id } = first()
  const steps = history().pastStates.length
  store().addCommentReply('A', id, '  ', ME)
  store().editCommentText('A', id, id, '太細')
  store().editCommentText('A', id, id, '')
  store().editCommentText('A', id, 'gone', '太粗')
  store().setCommentDone('A', id, false, ME)
  store().deleteCommentReply('A', id, 'gone')
  store().deleteComment('A', 'gone')
  expect(history().pastStates.length).toBe(steps)
})

it('writes no name that a file cannot hold', () => {
  const by = { author: `  Amy\u0000\nLee\u001b ${'字'.repeat(48)}😀😀` }
  const name = `Amy Lee ${'字'.repeat(48)}`
  store().addComment('A', PLACE, 'look', by)
  const { id } = first()
  store().addCommentReply('A', id, 'yes', by)
  store().setCommentDone('A', id, true, by)
  expect(first()).toMatchObject({
    author: expect.stringMatching(new RegExp(`^${name}`)),
    replies: [{ author: first().author }],
    doneBy: first().author,
  })
  expect(first().author).not.toMatch(/[\p{Cc}\p{Cs}]/u)
})

it('forgets what was typed when the project is closed', () => {
  store().setCommentDraft('k', '還沒送')
  store().openComment({ glyphId: 'A', place: PLACE, from: 'canvas' })
  store().closeProjectState()
  expect(store().commentDrafts).toEqual({})
  expect(store().openedComment).toBeNull()
})
