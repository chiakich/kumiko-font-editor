import { expect, it } from 'vitest'
import type { GlyphComment } from '@/domain'
import { createGlyphCopies } from '@/domain'
import { mergeComments, shareComments } from '@/lib/glyph/glyphCommentMerge'
import {
  countOpenComments,
  GLYPH_COMMENTS_KEY,
  listCommentsByAge,
  listCommentsOfLayer,
  putStoredComments,
  takeStoredComments,
} from '@/lib/glyph/glyphComments'

const comment = (id: string, fields: Partial<GlyphComment> = {}) => ({
  id,
  x: 1,
  y: 2,
  text: id,
  masterId: 'M',
  ...fields,
})

it('reads what a repository may hold without failing or losing it', () => {
  const good = { id: 7, x: '12.5', y: 0, text: 100, done: 1, author: 5 }
  const bad = [
    null,
    'text',
    [],
    { id: 'x' },
    { id: 'x', text: 'no place' },
    { id: 'x', text: 't', x: 'NaN', y: 0 },
    { id: 'x', text: 't', x: Infinity, y: 0 },
    { id: 'x', text: {}, x: 0, y: 0 },
    { id: 'x', text: 't', x: 0, y: 0, author: ['a'] },
    { id: 'x', text: 't', x: 0, y: 0, replies: 'none' },
    { id: 'x', text: 't', x: 0, y: 0, replies: [{ id: 'r' }] },
    { id: '7', text: 'the same id again', x: 0, y: 0 },
    { id: 'i'.repeat(5000), text: 't', x: 0, y: 0 },
  ]
  const { comments, rest } = takeStoredComments(
    { [GLYPH_COMMENTS_KEY]: [good, ...bad], other: 1 },
    'M'
  )
  expect(comments).toEqual([
    {
      id: '7',
      x: 12.5,
      y: 0,
      text: '100',
      done: true,
      author: '5',
      masterId: 'M',
    },
  ])
  expect(rest).toEqual({ [GLYPH_COMMENTS_KEY]: bad, other: 1 })
  expect(putStoredComments(rest, comments!, 'M')).toMatchObject({
    [GLYPH_COMMENTS_KEY]: [{ id: '7' }, ...bad],
  })
  for (const value of ['text', 5, { a: 1 }]) {
    expect(takeStoredComments({ [GLYPH_COMMENTS_KEY]: value }, 'M')).toEqual({
      comments: undefined,
      rest: { [GLYPH_COMMENTS_KEY]: [value] },
    })
  }
})

it('files comments with their drawing, or with the default one', () => {
  const glyph = {
    comments: [comment('a'), comment('b', { masterId: 'gone' })],
    layers: { M: { id: 'M' }, B: { id: 'B' }, x: { id: 'x', type: 'backup' } },
  }
  const ids = (layerId: string, defaultId: string | null) =>
    listCommentsOfLayer(glyph, layerId, defaultId).map(({ id }) => id)
  expect([ids('M', 'M'), ids('B', 'M')]).toEqual([['a', 'b'], []])
  expect([ids('M', 'B'), ids('B', 'B')]).toEqual([['a'], ['b']])
  expect([ids('M', null), ids('B', null), ids('x', null)]).toEqual([
    ['a'],
    ['b'],
    [],
  ])
  const stored = putStoredComments(null, [glyph.comments[1]], 'M')
  expect(stored).toEqual({
    [GLYPH_COMMENTS_KEY]: [
      { id: 'b', x: 1, y: 2, text: 'b', masterId: 'gone' },
    ],
  })
  expect(takeStoredComments(stored, 'M').comments).toEqual([glyph.comments[1]])
})

it('merges by comment and by field', () => {
  const at = (day: number) => `2026-01-0${day}T00:00:00Z`
  const base = [
    comment('text', { created: at(1) }),
    comment('replies', { replies: [{ id: 'r1', text: '1' }] }),
    comment('deleted here'),
    comment('deleted there'),
    comment('state', { created: at(1) }),
  ]
  const ours = [
    { ...base[0], text: 'later', edited: at(4), done: true, doneAt: at(2) },
    { ...base[1], replies: [{ id: 'r2', text: 'ours' }] },
    { ...base[3], text: 'edited though deleted there' },
    { ...base[4], done: true, doneBy: 'me', doneAt: at(2) },
    comment('new here'),
  ]
  const theirs = [
    { ...base[0], text: 'earlier', edited: at(3), mark: 'kept' },
    {
      ...base[1],
      replies: [...base[1].replies!, { id: 'r3', text: 'theirs' }],
    },
    { ...base[2], text: 'edited though deleted here' },
    { ...base[4], done: false, doneBy: 'you', doneAt: at(3) },
    comment('new there'),
  ]
  const expected = [
    {
      ...base[0],
      text: 'later',
      edited: at(4),
      done: true,
      doneAt: at(2),
      mark: 'kept',
    },
    {
      ...base[1],
      replies: [
        { id: 'r3', text: 'theirs' },
        { id: 'r2', text: 'ours' },
      ],
    },
    theirs[3],
    comment('new there'),
    comment('new here'),
  ]
  expect(mergeComments(base, ours, theirs)).toEqual(expected)
  const other = mergeComments(base, theirs, ours)
  expect(other.map(({ id }) => id).sort()).toEqual(
    expected.map(({ id }) => id).sort()
  )
  expect(other[0]).toEqual(expected[0])
  expect(mergeComments(undefined, ours, ours)).toEqual(ours)
})

it('takes who marked it done from the side whose mark counts', () => {
  const at = (day: number) => `2026-01-0${day}T00:00:00Z`
  const base = [comment('a', { created: at(1) })]
  const marked = [{ ...base[0], done: true, doneBy: 'me', doneAt: at(2) }]
  const reopened = [{ ...base[0], done: false, doneAt: at(3) }]
  expect(mergeComments(base, marked, reopened)).toEqual(reopened)
  expect(mergeComments(base, reopened, marked)).toEqual(reopened)
})

it('counts what was sent and is upstream as shared', () => {
  const base = [comment('old'), comment('gone'), comment('gone there')]
  const sent = [
    { ...base[0], done: true, doneBy: 'me', text: 'mine' },
    comment('sent', { replies: [{ id: 'r', text: 'r' }] }),
    comment('waiting'),
    base[2],
  ]
  const theirs = [
    { ...sent[0], text: 'theirs' },
    { ...sent[1], replies: [...sent[1].replies!, { id: 's', text: 's' }] },
    comment('theirs'),
  ]
  expect(shareComments(base, sent, theirs)).toEqual([
    { ...sent[0], text: 'old' },
    sent[1],
    base[2],
  ])
})

it('counts open comments and lists them by age', () => {
  const comments = [
    comment('second', { created: '2026-02-01T00:00:00Z' }),
    comment('first', { created: '2026-01-01T00:00:00Z', done: true }),
    comment('unknown', { created: 'yesterday' }),
  ]
  expect(countOpenComments({ comments })).toBe(2)
  expect(listCommentsByAge({ comments }).map(({ id }) => id)).toEqual([
    'unknown',
    'first',
    'second',
  ])
})

it('leaves the comments behind when a glyph is copied', () => {
  const [copy] = createGlyphCopies(
    [{ id: 'A', name: 'A', comments: [comment('a')] }],
    ['A']
  )
  expect(copy).not.toHaveProperty('comments')
})
