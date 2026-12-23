import 'fake-indexeddb/auto'
import git from 'isomorphic-git'
import { beforeEach, expect, it, vi } from 'vitest'
import type { GlyphComment, GlyphCommentReply } from '@/domain'
import { deterministicStringify } from '@/domain/deterministicStringify'
import { parseGlifText } from '@/lib/fontFormats/ufoGlif'
import { serializePlistValue } from '@/lib/fontFormats/ufoPlist'
import {
  readTreeOids,
  writeTextBlob,
  writeTreeFrom,
} from '@/lib/git/commitTree'
import { resolveHeadSha } from '@/lib/git/contentHead'
import { collectLocalChanges } from '@/lib/git/localChanges'
import {
  GLYPH_COMMENTS_KEY,
  takeStoredComments,
} from '@/lib/glyph/glyphComments'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import { saveKumikoGlyphRecord } from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const harness = await import('./multiMasterHarness')

beforeEach(resetRemote)

type Comment = Omit<GlyphComment, 'masterId'>
interface FileState {
  width: number
  comments: Comment[]
}
type State = Record<string, FileState>

const FILES = ['A', 'B'].flatMap((glyph) =>
  ['Light', 'Bold'].map((master) => ({
    glyph,
    master,
    path: `${master}.ufo/glyphs/${glyph}.glif`,
  }))
)
const PATHS = FILES.map(({ path }) => path)
const WIDTHS = [500, 510, 520]

const inOneStyle = (text: string) =>
  text.replace(
    "<?xml version='1.0' encoding='UTF-8'?>",
    '<?xml version="1.0" encoding="UTF-8"?>'
  )

const write = (glyph: string, { width, comments }: FileState) => {
  // As a change of the width leaves it: with the outline it had.
  const text = inOneStyle(harness.glif(glyph, 500)).replace(
    '<advance width="500"/>',
    `<advance width="${width}"/>`
  )
  if (comments.length === 0) return text
  const lib = serializePlistValue({ [GLYPH_COMMENTS_KEY]: comments }, 2, {
    xmlQuote: "'",
    selfClosingSpace: false,
    plistIndent: '  ',
    plistIndentRoot: false,
    escapeQuotesInText: false,
  })
  return text.replace('</glyph>', `  <lib>\n${lib}\n  </lib>\n</glyph>`)
}

const read = (text: string): FileState => {
  const { lib, advance } = parseGlifText(text, '')
  return {
    width: advance!.width!,
    comments: (takeStoredComments(lib, '').comments ?? []).map((item) => {
      const comment: Partial<GlyphComment> = { ...item }
      delete comment.masterId
      return comment as Comment
    }),
  }
}

const readAll = (files: Record<string, string>): State =>
  Object.fromEntries(PATHS.map((path) => [path, read(files[path])]))

// In the order of their ids, as a merge may list them in any other.
const sorted = (state: State) =>
  Object.fromEntries(
    PATHS.map((path) => [
      path,
      {
        width: state[path].width,
        comments: state[path].comments
          .map(({ replies, ...comment }) => ({
            ...comment,
            replies: [...(replies ?? [])].sort(byId),
          }))
          .sort(byId),
      },
    ])
  )
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)

const isEqual = (a: unknown, b: unknown) =>
  deterministicStringify([a]) === deterministicStringify([b])

// What a merge has to give, told apart from how it is done.
const pickLater = <T>(
  [base, ours, theirs]: (T | undefined)[],
  timeOf: (item: T) => string | undefined,
  valueOf: (item: T) => object
) => {
  const [former, own, other] = [base, ours, theirs].map((item) =>
    JSON.stringify(item ? valueOf(item) : null)
  )
  if (own === former) return valueOf(theirs!)
  if (other === former) return valueOf(ours!)
  return valueOf(
    (timeOf(ours!) ?? '') > (timeOf(theirs!) ?? '') ? ours! : theirs!
  )
}

const expectItems = <T extends GlyphCommentReply>(
  [base, ours, theirs]: T[][],
  merge: (versions: (T | undefined)[]) => T
) =>
  [...new Set([...theirs, ...ours].map(({ id }) => id))].flatMap((id) => {
    const versions = [base, ours, theirs].map((list) =>
      list.find((item) => item.id === id)
    )
    const [former, own, other] = versions
    if (own && other) return [merge(versions)]
    return former ? [] : [(own ?? other)!]
  })

const expectComments = (versions: Comment[][]) =>
  expectItems(versions, (comments) => {
    const own = comments[1]!
    return {
      id: own.id,
      x: own.x,
      y: own.y,
      author: own.author,
      created: own.created,
      ...pickLater(
        comments,
        ({ edited }) => edited,
        ({ text, edited }) => ({ text, ...(edited ? { edited } : {}) })
      ),
      ...pickLater(
        comments,
        ({ doneAt }) => doneAt,
        ({ done, doneBy, doneAt }) => (doneAt ? { done, doneBy, doneAt } : {})
      ),
      replies: expectItems(
        comments.map((comment) => comment?.replies ?? []),
        ([, reply]) => reply!
      ),
    } as Comment
  })

// What was sent and is upstream by now belongs to both sides.
const expectShared = <T extends GlyphCommentReply>(
  base: T[],
  head: T[],
  theirs: T[],
  share: (versions: (T | undefined)[]) => T
) => [
  ...theirs.flatMap((item) => {
    const [former, own] = [base, head].map((list) =>
      list.find(({ id }) => id === item.id)
    )
    return own ? [share([former, own, item])] : []
  }),
  ...base.filter(
    ({ id }) =>
      [head, theirs].filter((list) => list.some((item) => item.id === id))
        .length === 1
  ),
]

const shareState = (
  base: FileState,
  head: FileState,
  theirs: FileState
): FileState => ({
  width: head.width === theirs.width ? head.width : base.width,
  comments: expectShared(
    base.comments,
    head.comments,
    theirs.comments,
    ([former, own, other]) => {
      const { text, edited } = own!.text === other!.text ? own! : (former ?? {})
      const { done, doneBy, doneAt } =
        own!.doneAt === other!.doneAt ? own! : (former ?? {})
      return {
        ...own!,
        text,
        edited,
        done,
        doneBy,
        doneAt,
        replies: expectShared(
          former?.replies ?? [],
          own!.replies ?? [],
          other!.replies ?? [],
          ([, reply]) => reply!
        ),
      } as Comment
    }
  ),
})

const isContested = (base: FileState, ours: FileState, theirs: FileState) =>
  ours.width !== base.width &&
  theirs.width !== base.width &&
  ours.width !== theirs.width

const expectMerge = (
  base: State,
  head: State,
  ours: State,
  theirs: State,
  resolutions: Record<string, SyncConflictResolution> = {}
): State =>
  Object.fromEntries(
    PATHS.map((path) => {
      const [own, other] = [ours[path], theirs[path]]
      const former = shareState(base[path], head[path], other)
      const resolution = resolutions[path]
      const contested = isContested(former, own, other)
      if (contested && !resolution) return [path, own]
      return [
        path,
        {
          width: (
            contested
              ? resolution === 'keepLocal'
              : other.width === former.width
          )
            ? own.width
            : other.width,
          comments: expectComments([
            former.comments,
            own.comments,
            other.comments,
          ]),
        },
      ]
    })
  )

const createRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296
}

const runSequence = async (seed: number, steps: number) => {
  const random = createRandom(seed)
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(random() * list.length)]
  const pickPath = () => (random() < 0.6 ? PATHS[0] : pick(PATHS))
  const log: string[] = []
  let tick = 0
  const now = () =>
    new Date(Date.UTC(2026, 0, 1) + (tick += 1000)).toISOString()
  const newItem = (by: string) => {
    const created = now()
    return { id: `${by}-${tick / 1000}`, text: `text ${tick}`, created }
  }

  const change = (
    state: State,
    path: string,
    by: string,
    isWidth = false
  ): State => {
    const { width, comments } = state[path]
    const next = (file: Partial<FileState>) => ({
      ...state,
      [path]: { width, comments, ...file },
    })
    const comment = pick(comments)
    const action = isWidth
      ? 'width'
      : comment
        ? pick(['width', 'add', 'text', 'done', 'reply', 'unreply', 'delete'])
        : pick(['width', 'add'])
    const put = (fields: Partial<Comment>) =>
      next({
        comments: comments.map((item) =>
          item === comment ? { ...item, ...fields } : item
        ),
      })
    log.push(`${by} ${action} ${path}`)
    switch (action) {
      case 'width':
        return next({ width: pick(WIDTHS.filter((item) => item !== width)) })
      case 'add': {
        const { id, ...rest } = newItem(by)
        return next({
          comments: [...comments, { id, x: 1, y: 2, author: by, ...rest }],
        })
      }
      case 'text':
        return put({ text: `edit ${tick}`, edited: now() })
      case 'done':
        return put({ done: !comment.done, doneBy: by, doneAt: now() })
      case 'reply':
        return put({
          replies: [...(comment.replies ?? []), { author: by, ...newItem(by) }],
        })
      case 'unreply':
        return put({ replies: comment.replies?.slice(1) })
      default:
        return next({ comments: comments.filter((item) => item !== comment) })
    }
  }

  const first: State = Object.fromEntries(
    PATHS.map((path) => [
      path,
      {
        width: 500,
        comments: path.startsWith('Light')
          ? [{ x: 1, y: 2, author: 'first', ...newItem('first') }]
          : [],
      },
    ])
  )
  const filesOf = (state: State) =>
    Object.fromEntries(
      FILES.map(({ glyph, path }) => [path, write(glyph, state[path])])
    )
  const untouched = Object.fromEntries(
    Object.entries(harness.BASE).map(([path, text]) => [path, inOneStyle(text)])
  )
  resetRemote()
  const project = await harness.setup(
    `random-${seed}`,
    {},
    { ...untouched, ...filesOf(first) }
  )
  const { worktree } = project

  const readProject = async (): Promise<State> => {
    const glyphs = await project.glyphs()
    return Object.fromEntries(
      FILES.map(({ glyph, master, path }) => {
        const record = glyphs.get(glyph)!
        return [
          path,
          {
            width: record.layers[master].metrics.width,
            comments: (record.comments ?? []).flatMap(
              ({ masterId, ...comment }) =>
                masterId === master ? [comment] : []
            ),
          },
        ]
      })
    )
  }
  const saveProject = async (from: State, to: State) => {
    for (const name of ['A', 'B']) {
      const own = FILES.filter(({ glyph }) => glyph === name)
      if (own.every(({ path }) => from[path] === to[path])) continue
      for (const { master, path } of own) {
        await project.setWidth(name, master, to[path].width)
      }
      const glyph = (await project.glyphs()).get(name)!
      await saveKumikoGlyphRecord({
        ...glyph,
        updatedAt: glyph.updatedAt + 1,
        comments: own.flatMap(({ master, path }) =>
          to[path].comments.map((comment) => ({ ...comment, masterId: master }))
        ),
      })
    }
  }

  let base = first
  let remote = first
  const changedBack = new Set<string>()
  const check = async (isSettled: boolean) => {
    const where = `seed ${seed}: ${log.join(', ')}`
    const headSha = (await resolveHeadSha(worktree)) ?? project.base
    const headOids = await readTreeOids(worktree, headSha)
    const [local, head] = [
      sorted(await readProject()),
      sorted(readAll(await project.filesAt(headSha))),
    ]
    const glyphs = await project.glyphs()
    for (const name of ['A', 'B']) {
      const isChanged = FILES.some(
        ({ glyph, path }) => glyph === name && !isEqual(local[path], head[path])
      )
      const isDirty = glyphs.get(name)!.syncDirty === 1
      if (isChanged || (isSettled && !changedBack.has(name))) {
        expect(isDirty, `${name} unsent, ${where}`).toBe(isChanged)
      }
      // Counted as unsent until the next send, with or without a pull.
      if (isDirty && !isChanged) changedBack.add(name)
      else changedBack.delete(name)
    }
    const { oids } = await collectLocalChanges({
      worktree,
      projectId: `random-${seed}`,
      head: { sha: headSha, isTrusted: true },
      headOids,
    })
    const next = await project.filesAt(
      await git.commit({
        fs: worktree.fs,
        dir: worktree.dir,
        message: 'next',
        author: { name: 'next', email: 'next@example.test' },
        tree: await writeTreeFrom(worktree, headSha, oids),
        parent: [headSha],
        noUpdateBranch: true,
      })
    )
    expect(sorted(readAll(next)), `next export, ${where}`).toEqual(local)
    expect({ ...next, ...filesOf(first) }, `other files, ${where}`).toEqual({
      ...untouched,
      ...filesOf(first),
    })
  }
  const headState = async () =>
    readAll(
      await project.filesAt((await resolveHeadSha(worktree)) ?? project.base)
    )
  const commitRemote = async (state: State, parents: string[]) => {
    const oids = new Map<string, string>()
    for (const [path, text] of Object.entries(filesOf(state))) {
      oids.set(path, await writeTextBlob(worktree, text))
    }
    heads.set(
      'owner/repo:main',
      await git.commit({
        fs: worktree.fs,
        dir: worktree.dir,
        message: 'upstream',
        author: { name: 'Upstream', email: 'upstream@example.test' },
        tree: await writeTreeFrom(worktree, parents[0], oids),
        parent: parents,
        noUpdateBranch: true,
      })
    )
    remote = state
  }

  // Steps that only matter together would hardly ever follow each other.
  const plans = [
    ['local width', 'upstream width', 'local', 'upstream', 'pull'],
    ['local width', 'send', 'revert', 'upstream', 'pull'],
    ['local', 'send', 'squash', 'upstream', 'local', 'pull'],
  ]
  const planned: string[] = []
  let place = PATHS[0]
  for (let step = 0; step < steps; step += 1) {
    if (planned.length === 0) {
      place = pickPath()
      if (random() < 0.2) planned.push(...pick(plans))
    }
    const path = random() < 0.7 ? place : pick(PATHS)
    const action =
      planned.shift() ??
      pick([
        ...['local', 'local', 'local', 'revert', 'send', 'send'],
        ...['upstream', 'upstream', 'upstream', 'pull', 'pull'],
        pick(['merge', 'squash']),
      ])
    log.push(action)
    const upstreamSha = heads.get('owner/repo:main')!
    switch (action) {
      case 'local':
      case 'local width': {
        const state = await readProject()
        await saveProject(
          state,
          change(state, path, 'local', action === 'local width')
        )
        await check(false)
        break
      }
      case 'revert': {
        const state = await readProject()
        await saveProject(state, { ...state, [path]: base[path] })
        await check(false)
        break
      }
      case 'send': {
        const state = sorted(await readProject())
        const sent = await project.filesAt(await project.send())
        expect(sorted(readAll(sent))).toEqual(state)
        changedBack.clear()
        await check(true)
        break
      }
      case 'upstream':
      case 'upstream width':
        await commitRemote(
          change(remote, path, 'upstream', action === 'upstream width'),
          [upstreamSha]
        )
        break
      case 'merge':
      case 'squash': {
        const headSha = (await resolveHeadSha(worktree)) ?? project.base
        const head = await headState()
        const isSquashed = action === 'squash'
        await commitRemote(
          expectMerge(
            base,
            head,
            head,
            remote,
            Object.fromEntries(PATHS.map((path) => [path, 'takeRemote']))
          ),
          isSquashed ? [upstreamSha] : [upstreamSha, headSha]
        )
        if (!isSquashed) base = head
        break
      }
      default: {
        const resolutions = Object.fromEntries(
          PATHS.map((path) => [
            path,
            pick(['keepLocal', 'takeRemote'] as const),
          ])
        )
        const head = await headState()
        const before = await readProject()
        let isEditedBetween = false
        const pullWith = async (chosen: typeof resolutions) => {
          log[log.length - 1] += ` ${JSON.stringify(chosen)}`
          const state = await readProject()
          const { remainingConflicts } = await project.pull(chosen)
          expect(
            sorted(await readProject()),
            `seed ${seed}: ${log.join(', ')}`
          ).toEqual(sorted(expectMerge(base, head, state, remote, chosen)))
          return remainingConflicts === 0
        }
        // Some are decided first, and work can go on before the rest are.
        const some = Object.fromEntries(
          Object.entries(resolutions).filter(() => random() < 0.3)
        )
        if (random() < 0.5 && !(await pullWith(some))) {
          if (random() < 0.5) {
            isEditedBetween = true
            const state = await readProject()
            await saveProject(state, change(state, pickPath(), 'local'))
          }
          log.push('again')
          await pullWith(resolutions)
        } else {
          await pullWith(resolutions)
        }
        const former = sorted(base)
        base = remote
        await check(true)
        // Where the project took what upstream changed, what it had sent before
        // is not left in the commit to be undone by the next send.
        const [local, committed, upstream] = [
          await readProject(),
          await headState(),
          remote,
        ].map(sorted)
        for (const path of PATHS) {
          if (
            !isEditedBetween &&
            isEqual(sorted(before)[path], sorted(head)[path])
          ) {
            expect(local[path], `${path} unsent, ${log.join(', ')}`).toEqual(
              committed[path]
            )
          }
          if (
            isEqual(former[path], upstream[path]) ||
            !isEqual(local[path], upstream[path])
          ) {
            continue
          }
          expect(committed[path], `${path}, ${log.join(', ')}`).toEqual(
            upstream[path]
          )
        }
      }
    }
  }
}

// 15, 31 and 32 find mistakes that few others do: with what upstream squashed in
// and with a revert in another master.
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 31, 32]

it('agrees with itself whatever both sides do', async () => {
  for (const seed of SEEDS) {
    await runSequence(seed, 20)
  }
}, 60_000)
