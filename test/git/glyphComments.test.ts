import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { GlyphComment } from '@/domain'
import { parseXmlPlist, serializePlistValue } from '@/lib/fontFormats/ufoPlist'
import { resolveHeadSha } from '@/lib/git/contentHead'
import { GLYPH_COMMENTS_KEY } from '@/lib/glyph/glyphComments'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import {
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { loadProjectDraft } from '@/lib/project/projectRepository'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const harness = await import('./multiMasterHarness')
const { setup } = harness

// The way Kumiko writes a font whose plists start like this.
const inOneStyle = (text: string) =>
  text.replace(
    "<?xml version='1.0' encoding='UTF-8'?>",
    '<?xml version="1.0" encoding="UTF-8"?>'
  )
const glif = (name: string, width: number) =>
  inOneStyle(harness.glif(name, width))
const BASE = Object.fromEntries(
  Object.entries(harness.BASE).map(([path, text]) => [path, inOneStyle(text)])
)

beforeEach(resetRemote)

const LIGHT = 'Light.ufo/glyphs/A.glif'
const BOLD = 'Bold.ufo/glyphs/A.glif'

const comment = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  x: 100,
  y: 700,
  text: `text of ${id}`,
  author: 'Amy',
  created: '2026-01-01T00:00:00.000Z',
  ...fields,
})

const withLib = (text: string, lib: Record<string, unknown>) =>
  text.replace(
    '</glyph>',
    `  <lib>\n${serializePlistValue(lib, 2, {
      xmlQuote: "'",
      selfClosingSpace: false,
      plistIndent: '  ',
      plistIndentRoot: false,
      escapeQuotesInText: false,
    })}\n  </lib>\n</glyph>`
  )
const file = (width: number, ...comments: unknown[]) =>
  comments.length > 0
    ? withLib(glif('A', width), { [GLYPH_COMMENTS_KEY]: comments })
    : glif('A', width)

type Project = Awaited<ReturnType<typeof setup>>

const commentsOf = async (id: string) =>
  (await loadProjectDraft(id))!.fontData.glyphs.A.comments

const edit = async (
  project: Project,
  change: (comments: GlyphComment[]) => unknown[]
) => {
  const glyph = (await project.glyphs()).get('A')!
  const comments = change(glyph.comments ?? []) as GlyphComment[]
  await saveKumikoGlyphRecord({
    ...glyph,
    comments: comments.length > 0 ? comments : undefined,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
  })
}

const pullChanged = async (
  project: Project,
  files: Record<string, string>,
  resolutions?: Record<string, SyncConflictResolution>
) => {
  const sha = await project.commit(files, project.base)
  heads.set('owner/repo:main', sha)
  return project.pull(resolutions)
}

const widthsOf = async (project: Project) => {
  const { layers } = (await project.glyphs()).get('A')!
  return [layers.Light, layers.Bold].map((layer) => layer.metrics.width)
}

it('reads the comments of each master and writes them back unchanged', async () => {
  const files = {
    ...BASE,
    [LIGHT]: withLib(glif('A', 500), {
      'com.github.tool': 'keep',
      [GLYPH_COMMENTS_KEY]: [
        comment('a', { login: 'amy', mood: 'happy' }),
        'not a comment',
        comment('', {}),
      ],
      'public.verticalOrigin': 880,
    }),
    [BOLD]: file(
      600,
      comment('b', {
        done: true,
        replies: [{ id: 'r', text: 'yes\n  “<&>”', extra: 1 }],
      })
    ),
  }
  const project = await setup('read', {}, files)
  expect(await commentsOf('read')).toEqual([
    { ...comment('a', { login: 'amy', mood: 'happy' }), masterId: 'Light' },
    {
      ...comment('b', {
        done: true,
        replies: [{ id: 'r', text: 'yes\n  “<&>”', extra: 1 }],
      }),
      masterId: 'Bold',
    },
  ])
  await edit(project, (comments) => comments)
  expect(await project.filesAt(await project.send())).toEqual(files)
})

it('changes no file of a glyph without comments', async () => {
  const project = await setup('none', {}, BASE)
  await edit(project, () => [])
  expect(await project.filesAt(await project.send())).toEqual(BASE)
})

it('sends a new comment in the file of its master only', async () => {
  const project = await setup('new', {}, BASE)
  await edit(project, () => [comment('a', { masterId: 'Bold' })])
  expect(await project.filesAt(await project.send())).toEqual({
    ...BASE,
    [BOLD]: file(600, comment('a')),
  })
  await edit(project, () => [])
  expect(await project.filesAt(await project.send())).toEqual(BASE)
})

it('takes in comments of both sides', async () => {
  const project = await setup(
    'both',
    {},
    { ...BASE, [LIGHT]: file(500, comment('old'), comment('gone')) }
  )
  await edit(project, ([old]) => [old, comment('mine', { masterId: 'Light' })])
  const result = await pullChanged(project, {
    [LIGHT]: file(
      500,
      comment('old', { done: true, doneBy: 'Bob' }),
      comment('gone', { text: 'edited there' }),
      comment('theirs')
    ),
  })
  expect(result.remainingConflicts).toBe(0)
  const merged = [
    comment('old', { done: true, doneBy: 'Bob' }),
    comment('theirs'),
    comment('mine'),
  ]
  expect(await commentsOf('both')).toEqual(
    merged.map((item) => ({ ...item, masterId: 'Light' }))
  )
  // The next send gives the others exactly this.
  expect(await project.filesAt(await project.send())).toEqual({
    ...BASE,
    [LIGHT]: file(500, ...merged),
  })
})

it('keeps the drawing of one side with the comments of the other', async () => {
  const project = await setup('ours', {}, BASE)
  await project.setWidth('A', 'Light', 555)
  expect(
    await pullChanged(project, { [LIGHT]: file(500, comment('theirs')) })
  ).toMatchObject({ remainingConflicts: 0 })
  expect(await widthsOf(project)).toEqual([555, 600])
  expect(await commentsOf('ours')).toMatchObject([{ id: 'theirs' }])
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toContain('width="555"')
  expect(sent[LIGHT]).toContain('text of theirs')

  resetRemote()
  const other = await setup('theirs', {}, BASE)
  await edit(other, () => [comment('mine', { masterId: 'Light' })])
  expect(await pullChanged(other, { [LIGHT]: file(444) })).toMatchObject({
    remainingConflicts: 0,
  })
  expect(await widthsOf(other)).toEqual([444, 600])
  expect(await other.filesAt(await other.send())).toEqual({
    ...BASE,
    [LIGHT]: file(444, comment('mine')),
  })
})

it('merges the comments when a drawing has to be chosen', async () => {
  for (const resolution of ['keepLocal', 'takeRemote'] as const) {
    resetRemote()
    const project = await setup(resolution, {}, BASE)
    await project.setWidth('A', 'Light', 555)
    await edit(project, () => [comment('mine', { masterId: 'Light' })])
    const files = { [LIGHT]: file(444, comment('theirs')) }
    expect(await pullChanged(project, files)).toMatchObject({
      remainingConflicts: 1,
    })
    expect(await commentsOf(resolution)).toMatchObject([{ id: 'mine' }])
    await project.pull({ [LIGHT]: resolution })
    expect(await widthsOf(project)).toEqual([
      resolution === 'keepLocal' ? 555 : 444,
      600,
    ])
    expect(await commentsOf(resolution)).toMatchObject([
      { id: 'theirs' },
      { id: 'mine' },
    ])
    const sent = await project.filesAt(await project.send())
    expect(sent[LIGHT]).toContain('text of theirs')
    expect(sent[LIGHT]).toContain('text of mine')
  }
})

it('merges comments that were sent but not yet taken upstream', async () => {
  const project = await setup('sent', {}, BASE)
  await edit(project, () => [comment('mine', { masterId: 'Light' })])
  await project.send()
  expect(
    await pullChanged(project, { [LIGHT]: file(500, comment('theirs')) })
  ).toMatchObject({ remainingConflicts: 0 })
  await edit(project, (comments) => comments)
  expect(await project.filesAt(await project.send())).toEqual({
    ...BASE,
    [LIGHT]: file(500, comment('theirs'), comment('mine')),
  })
})

const isDirty = async (project: Project) =>
  (await project.glyphs()).get('A')!.syncDirty === 1

const headOf = async (project: Project) =>
  project.filesAt((await resolveHeadSha(project.worktree))!)

it('does not commit an outline that was sent and then reverted', async () => {
  const project = await setup('reverted', {}, BASE)
  await project.setWidth('A', 'Light', 555)
  await project.send()
  await project.setWidth('A', 'Light', 500)
  await pullChanged(project, { [LIGHT]: file(500, comment('theirs')) })
  expect(await widthsOf(project)).toEqual([500, 600])
  expect(await isDirty(project)).toBe(false)
  const files = { ...BASE, [LIGHT]: file(500, comment('theirs')) }
  expect(await headOf(project)).toEqual(files)
  expect(await project.filesAt(await project.send())).toEqual(files)
})

it('does not commit a comment that was sent and then deleted', async () => {
  const project = await setup('deleted', {}, BASE)
  await edit(project, () => [comment('mine', { masterId: 'Light' })])
  await project.send()
  await edit(project, () => [])
  await pullChanged(project, { [LIGHT]: file(500, comment('theirs')) })
  expect(await commentsOf('deleted')).toMatchObject([{ id: 'theirs' }])
  const files = { ...BASE, [LIGHT]: file(500, comment('theirs')) }
  expect(await headOf(project)).toEqual(files)
  expect(await project.filesAt(await project.send())).toEqual(files)
})

it('sends the rest of a deletion that a pull could only merge', async () => {
  const project = await setup('replaced', {}, BASE)
  await edit(project, () => [comment('mine', { masterId: 'Light' })])
  await project.send()
  await edit(project, () => [comment('other', { masterId: 'Light' })])
  await pullChanged(project, { [LIGHT]: file(500, comment('theirs')) })
  expect(await isDirty(project)).toBe(true)
  expect(await project.filesAt(await project.send())).toEqual({
    ...BASE,
    [LIGHT]: file(500, comment('theirs'), comment('other')),
  })
})

it('keeps a revert in one master unsent when another one is pulled', async () => {
  const project = await setup('other-master', {}, BASE)
  await project.setWidth('A', 'Light', 555)
  await project.send()
  await project.setWidth('A', 'Light', 500)
  await pullChanged(project, { [BOLD]: file(666) })
  expect(await widthsOf(project)).toEqual([500, 666])
  expect(await isDirty(project)).toBe(true)
  expect(await project.filesAt(await project.send())).toEqual({
    ...BASE,
    [BOLD]: file(666),
  })
})

it('still sends a production name after a pull of the outline', async () => {
  for (const isSent of [false, true]) {
    resetRemote()
    const id = `production-${isSent}`
    const project = await setup(id, {}, BASE)
    if (isSent) {
      await project.setWidth('A', 'Light', 555)
      await project.send()
    }
    const glyph = (await project.glyphs()).get('A')!
    await saveKumikoGlyphRecord({
      ...glyph,
      production: 'A.prod',
      syncDirty: 1,
      updatedAt: glyph.updatedAt + 1,
    })
    await saveKumikoProjectRecord({
      ...(await loadKumikoProjectRecord(id))!,
      syncDirty: 1,
    })
    await pullChanged(
      project,
      { [LIGHT]: file(444, comment('theirs')) },
      { [LIGHT]: 'keepLocal' }
    )
    expect(await isDirty(project)).toBe(true)
    const sent = await project.filesAt(await project.send())
    expect(sent['Light.ufo/lib.plist']).toContain('A.prod')
    expect(sent['Bold.ufo/lib.plist']).toContain('A.prod')
    // Upstream has not taken it in when it changes the outline once more.
    await pullChanged(
      project,
      { [LIGHT]: file(333) },
      { [LIGHT]: 'takeRemote' }
    )
    expect((await project.glyphs()).get('A')).toMatchObject({
      production: 'A.prod',
      syncDirty: 0,
    })
  }
})

it('keeps what was undone after upstream squashed it in', async () => {
  const project = await setup('squashed', {}, BASE)
  await project.setWidth('A', 'Light', 555)
  await edit(project, () => [comment('mine', { masterId: 'Light' })])
  await project.send()
  const sent = (await headOf(project))[LIGHT]
  await project.setWidth('A', 'Light', 500)
  await edit(project, () => [])
  await pullChanged(project, {
    [LIGHT]: sent.replace(
      '      </array>',
      `${serializePlistValue(comment('theirs'), 4)}\n      </array>`
    ),
  })
  expect(await widthsOf(project)).toEqual([500, 600])
  expect(await commentsOf('squashed')).toMatchObject([{ id: 'theirs' }])
  expect(await project.filesAt(await project.send())).toEqual({
    ...BASE,
    [LIGHT]: file(500, comment('theirs')),
  })
})

it('leaves comments alone in a file that holds another glyph upstream', async () => {
  const contents = 'Light.ufo/glyphs/contents.plist'
  const upstream = {
    [LIGHT]: withLib(glif('A.alt', 444), {
      [GLYPH_COMMENTS_KEY]: [comment('theirs')],
    }),
    [contents]: BASE[contents].replace('<key>A</key>', '<key>A.alt</key>'),
  }
  for (const resolution of ['keepLocal', 'takeRemote'] as const) {
    resetRemote()
    const id = `moved-${resolution}`
    const project = await setup(id, {}, BASE)
    await edit(project, () => [comment('mine', { masterId: 'Light' })])
    await project.send()
    const mine = await headOf(project)
    expect(await pullChanged(project, upstream)).toMatchObject({
      remainingConflicts: 1,
    })
    await project.pull({ [LIGHT]: resolution })
    const head = await headOf(project)
    const expected = resolution === 'keepLocal' ? mine : upstream
    expect(head[LIGHT]).toBe(expected[LIGHT])
    expect(parseXmlPlist(head[contents])).toEqual(
      parseXmlPlist(expected[contents])
    )
    expect(await project.filesAt(await project.send())).toEqual(head)
  }
})

it('has nothing unsent after a pull that gives what was committed', async () => {
  for (const [id, header] of [
    ['clean', (text: string) => text],
    // Not the way Kumiko writes it.
    ['clean-style', (text: string) => text.replaceAll('  <', '\t<')],
  ] as const) {
    resetRemote()
    const project = await setup(id, {}, BASE)
    await edit(project, () => [comment('mine', { masterId: 'Light' })])
    await project.send()
    await pullChanged(project, {
      [LIGHT]: header(file(500, comment('theirs'))),
    })
    expect(await commentsOf(id)).toMatchObject([
      { id: 'theirs' },
      { id: 'mine' },
    ])
    expect(await isDirty(project)).toBe(false)
    await project.switchTo('main', false)
    expect(await commentsOf(id)).toMatchObject([{ id: 'theirs' }])
  }
})

it('has nothing unsent after taking the remote side', async () => {
  const project = await setup('taken', {}, BASE)
  await project.setWidth('A', 'Light', 555)
  await pullChanged(
    project,
    { [LIGHT]: file(444, comment('theirs')) },
    { [LIGHT]: 'takeRemote' }
  )
  expect(await widthsOf(project)).toEqual([444, 600])
  expect(await isDirty(project)).toBe(false)
  await project.switchTo('other', false)
  expect(await widthsOf(project)).toEqual([500, 600])
})
