import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseXmlTree } from '@/lib/fontFormats/xmlTree'
import { readTreeOids } from '@/lib/git/commitTree'
import {
  resolveContentHead,
  suspendContentHead,
  writeRef,
} from '@/lib/git/contentHead'
import { mergeGlyphOrder } from '@/lib/git/derivedPlistMerge'
import {
  switchGitProjectBranch,
  updateGitDraftFromUpstream,
} from '@/lib/git/gitSync'
import {
  deleteKumikoGlyphRecordBatch,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  markKumikoGlyphsSent,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import { UFO, glif, lib, plist, setup } from './collaborationHarness'
import { heads, resetRemote } from './fakeRemote'

vi.stubGlobal('self', { location: { origin: 'https://kumiko.test' } })
vi.mock('@/lib/git/remote', async (importOriginal) => {
  const { fetchRemoteBranch, pushBranch } = await import('./fakeRemote')
  return {
    ...(await importOriginal<typeof import('@/lib/git/remote')>()),
    fetchRemoteBranch,
    pushBranch,
  }
})

type Project = Awaited<ReturnType<typeof setup>>

const pathOf = (name: string) => `${UFO}/glyphs/${name}.glif`
const LIB = `${UFO}/lib.plist`
const projectOf = async (p: Project) =>
  (await loadKumikoProjectRecord(p.projectId))!
const patchProject = async (p: Project, patch: Partial<KumikoProjectRecord>) =>
  saveKumikoProjectRecord({ ...(await projectOf(p)), syncDirty: 1, ...patch })
const updateDraft = (p: Project) =>
  updateGitDraftFromUpstream({
    projectId: p.projectId,
    upstreamRepo: 'owner/repo',
    upstreamBranch: 'main',
    pushRepo: 'contributor/repo',
    pushBranch: 'draft',
    store: p.store,
  })

beforeEach(resetRemote)

describe('sending only what was confirmed', () => {
  it('holds back a glyph edited after the report', async () => {
    const p = await setup('safety-reviewed')
    await p.setWidth('bbb1', 640)
    const { unsentGlyphIds } = await p.report()
    await p.setWidth('aaa5', 777)

    const first = await p.send({ reviewedGlyphIds: unsentGlyphIds })
    expect(await p.readText(first, pathOf('bbb1'))).toContain('640')
    expect(await p.readText(first, pathOf('aaa5'))).toContain('500')
    expect(await p.readText(await p.send(), pathOf('aaa5'))).toContain('777')
  })

  it('keeps the old name of a struck-out rename', async () => {
    const p = await setup('safety-rename')
    const old = (await p.record('aaa5'))!
    await deleteKumikoGlyphRecordBatch([
      makeKumikoGlyphKey(p.projectId, 'aaa5'),
    ])
    await saveKumikoGlyphRecord({
      ...old,
      glyphId: 'ccc5',
      name: 'ccc5',
      syncDirty: 1,
      sourceData: { ufo: { fileName: 'aaa5.glif' } },
    })
    const project = await projectOf(p)
    await patchProject(p, {
      glyphOrder: project.glyphOrder.map((id) => (id === 'aaa5' ? 'ccc5' : id)),
    })
    await p.setWidth('bbb1', 640)

    const contents = `${UFO}/glyphs/contents.plist`
    const first = await p.send({ excludeGlyphIds: ['ccc5'] })
    expect(await p.readText(first, contents)).toContain('<key>aaa5</key>')
    expect(await p.readText(first, contents)).not.toContain('ccc5')
    const second = await p.send()
    expect(await p.readText(second, contents)).toContain('<key>ccc5</key>')
    expect(await p.readText(second, contents)).not.toContain('<key>aaa5</key>')
  })

  it('removes a background filed under its own name', async () => {
    const p = await setup('safety-background', {
      files: {
        [`${UFO}/bg/contents.plist`]: plist(
          '<dict><key>aaa1</key><string>other.glif</string></dict>'
        ),
        [`${UFO}/bg/other.glif`]: glif('aaa1', 100),
        [`${UFO}/bg/aaa1.glif`]: 'stray',
      },
    })
    const glyph = (await p.record('aaa1'))!
    await saveKumikoGlyphRecord({
      ...glyph,
      syncDirty: 1,
      layers: { [UFO]: { ...glyph.layers[UFO]!, background: null } },
    })
    const paths = await readTreeOids(p.worktree, await p.send())
    expect(paths.has(`${UFO}/bg/other.glif`)).toBe(false)
  })

  it('leaves a glyph unsent when its record is newer than what was sent', async () => {
    const p = await setup('safety-newer')
    await p.setWidth('bbb1', 640)
    await markKumikoGlyphsSent(
      [makeKumikoGlyphKey(p.projectId, 'bbb1')],
      (glyph) => glyph.updatedAt === -1
    )
    expect((await p.record('bbb1'))?.syncDirty).toBe(1)
  })
})

describe('taking in updates', () => {
  it('does not bring back a lib removed upstream', async () => {
    const p = await setup('safety-lib')
    await p.commitUpstream({ [LIB]: null })
    await p.pull()
    await patchProject(p, { unitsPerEm: 2048 })
    const first = await p.send()
    expect((await readTreeOids(p.worktree, first)).has(LIB)).toBe(false)
  })

  it('keeps unsent kerning when only the groups changed', async () => {
    const groups = (members: string) =>
      plist(`<dict><key>public.kern1.a</key><array>${members}</array></dict>`)
    const kerning = (value: number) =>
      plist(
        `<dict><key>public.kern1.a</key><dict><key>bbb1</key><integer>${value}</integer></dict></dict>`
      )
    const pair = (value: number) => ({
      id: 'p',
      left: { kind: 'class' as const, classId: 'own-id' },
      right: { kind: 'glyph' as const, glyph: 'bbb1' },
      value,
    })
    const p = await setup('safety-kerning', {
      files: {
        [`${UFO}/groups.plist`]: groups('<string>aaa1</string>'),
        [`${UFO}/kerning.plist`]: kerning(-80),
      },
      tweak: (project) => {
        project.kerningGroups = [
          { id: 'own-id', side: 'left', name: 'a', glyphs: ['aaa1'] },
        ]
        project.kerningPairs = [pair(-80)]
      },
    })
    await patchProject(p, { kerningPairs: [pair(-100)] })
    await p.commitUpstream({
      [`${UFO}/groups.plist`]: groups(
        '<string>aaa1</string><string>aaa5</string>'
      ),
    })
    await p.pull()
    const sent = await p.send()
    expect(await p.readText(sent, `${UFO}/kerning.plist`)).toContain('-100')
    expect(await p.readText(sent, `${UFO}/groups.plist`)).toContain('aaa5')
  })

  it('takes a production name without touching unsent outlines', async () => {
    const p = await setup('safety-production')
    await p.setWidth('bbb1', 640)
    await p.commitUpstream({
      [LIB]: lib(['aaa1', 'aaa5', 'bbb1']).replace(
        '</array>',
        '</array><key>public.postscriptNames</key><dict><key>bbb1</key><string>new.name</string></dict>'
      ),
    })
    await p.pull()
    expect(await p.record('bbb1')).toMatchObject({
      production: 'new.name',
      syncDirty: 1,
    })
    expect(await p.widthOf('bbb1')).toBe(640)
    expect(await p.readText(await p.send(), LIB)).toContain('new.name')
  })

  it('ignores listings outside the font', async () => {
    const p = await setup('safety-listing', {
      files: { 'scripts/contents.plist': '{ a = 1; }' },
    })
    await p.setWidth('bbb1', 640)
    await p.send()
    await p.commitUpstream({ 'scripts/contents.plist': '{ a = 2; }' })
    const { isPushed, commitSha } = await updateDraft(p)
    expect(isPushed).toBe(true)
    expect(await p.readText(commitSha!, 'scripts/contents.plist')).toContain(
      'a = 2'
    )
  })

  it('says when an update stayed local', async () => {
    const p = await setup('safety-local-update')
    await p.commitUpstream({ [pathOf('aaa5')]: glif('aaa5', 900) })
    expect((await updateDraft(p)).isPushed).toBe(false)
    expect(heads.has('contributor/repo:draft')).toBe(false)
  })

  it('merges additions when both sides made the same reorder', () => {
    expect(
      mergeGlyphOrder(
        ['a', 'b', 'c'],
        ['b', 'a', 'c', 'x'],
        ['b', 'a', 'c', 'y']
      )
    ).toEqual({ value: ['b', 'a', 'c', 'y', 'x'], conflicts: [] })
    const contested = mergeGlyphOrder(
      ['a', 'b', 'c'],
      ['b', 'a', 'c', 'x'],
      ['c', 'a', 'b', 'y']
    )
    expect(contested.conflicts).toHaveLength(1)
    expect(contested.value).toContain('x')
  })
})

describe('switching and trusting a version', () => {
  const switchTo = (p: Project) =>
    switchGitProjectBranch({
      target: { projectId: p.projectId, repo: 'owner/repo', branch: 'main' },
      store: p.store,
    })

  it('refuses a branch without the designspace', async () => {
    const p = await setup('safety-designspace', {
      tweak: (project) => {
        project.sourceData!.ufo!.designspacePath = 'Font.designspace'
      },
    })
    await p.commitUpstream({ [pathOf('aaa5')]: glif('aaa5', 900) })
    await expect(switchTo(p)).rejects.toThrow('Font.designspace')
    expect(await p.widthOf('aaa5')).toBe(500)
  })

  it('writes nothing when font metadata cannot be read', async () => {
    const p = await setup('safety-metadata')
    await p.commitUpstream({
      [pathOf('aaa5')]: glif('aaa5', 900),
      [`${UFO}/groups.plist`]: '<plist><dict>',
    })
    await expect(switchTo(p)).rejects.toThrow()
    expect(await p.widthOf('aaa5')).toBe(500)
  })

  it('distrusts an interrupted switch before anything was sent', async () => {
    const p = await setup('safety-interrupted')
    await suspendContentHead(p.worktree, p.base)
    const project = await projectOf(p)
    const head = () =>
      resolveContentHead({ worktree: p.worktree, project, canFetch: false })
    expect(await head()).toEqual({ sha: p.base, isTrusted: false })
  })

  it('distrusts a HEAD an earlier version moved on', async () => {
    const p = await setup('safety-marker')
    await p.setWidth('bbb1', 640)
    await p.send()
    const moved = await p.commitUpstream({
      [pathOf('aaa5')]: glif('aaa5', 900),
    })
    await writeRef(p.worktree, 'refs/heads/draft', moved)
    const head = await resolveContentHead({
      worktree: p.worktree,
      project: await projectOf(p),
      canFetch: false,
    })
    expect(head.isTrusted).toBe(false)
  })
})

it('reads a tag whose attribute holds a ">"', () => {
  expect(
    parseXmlTree('<a><b name="x > y"/><c n=\'>\'>t</c></a>', 'test').children
  ).toMatchObject([
    { tag: 'b', attrs: { name: 'x > y' } },
    { tag: 'c', text: 't' },
  ])
})
