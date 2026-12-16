import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import git from 'isomorphic-git'
import { readTreeOids } from '@/lib/git/commitTree'
import {
  switchGitProjectBranch,
  updateGitDraftFromUpstream,
} from '@/lib/git/gitSync'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import {
  NAMES,
  UFO,
  UPSTREAM,
  glif,
  listing,
  plist,
  setup,
} from './collaborationHarness'
import { heads, pushBranch, resetRemote } from './fakeRemote'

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

const DRAFT = 'contributor/repo:draft'
const pathOf = (name: string) => `${UFO}/glyphs/${name}.glif`
const has = async (p: Project, commit: string, path: string) =>
  (await readTreeOids(p.worktree, commit)).has(path)
const changesOf = async (p: Project) =>
  (await p.report()).entries
    .filter((entry) => entry.status !== 'unchanged')
    .map((entry) => `${entry.status} ${entry.path}`)
const setHead = async (p: Project, branch: string, sha: string) => {
  const { fs, dir } = p.worktree
  const ref = `refs/heads/${branch}`
  await git.writeRef({ fs, dir, ref, value: sha, force: true })
  await git.writeRef({
    fs,
    dir,
    ref: 'HEAD',
    value: ref,
    symbolic: true,
    force: true,
  })
}

beforeEach(resetRemote)

describe('holding changes back', () => {
  it('keeps a struck-out new glyph unsent whatever its file is called', async () => {
    const p = await setup('edge-new-glyph')
    await p.addGlyph('uni4E00')
    await p.setWidth('bbb1', 640)
    const entry = (await p.report()).localChanges.find(
      (item) => item.path === pathOf('uni4E_00')
    )
    expect(entry?.entity).toMatchObject({ name: 'uni4E00' })

    const first = await p.send({ excludeGlyphIds: ['uni4E00'] })
    expect(await has(p, first, pathOf('uni4E_00'))).toBe(false)
    expect(await p.readText(first, pathOf('bbb1'))).toContain('640')

    const second = await p.send()
    expect(await has(p, second, pathOf('uni4E_00'))).toBe(true)
    expect(await changesOf(p)).toEqual([])
  })

  it('remembers a struck-out deletion', async () => {
    const p = await setup('edge-deletion')
    await p.deleteGlyph('aaa5')
    await p.setWidth('bbb1', 640)
    const first = await p.send({ excludeGlyphIds: ['aaa5'] })
    expect(await has(p, first, pathOf('aaa5'))).toBe(true)

    const second = await p.send()
    expect(await has(p, second, pathOf('aaa5'))).toBe(false)
    expect(
      await p.readText(second, `${UFO}/glyphs/contents.plist`)
    ).not.toContain('aaa5')
  })

  it('keeps edits and deletions made while the push was running', async () => {
    const p = await setup('edge-edit-during-push')
    await p.setWidth('bbb1', 640)
    await p.send({}, async () => {
      await p.setWidth('bbb1', 777)
      await p.deleteGlyph('aaa5')
    })
    const second = await p.send()
    expect(await p.readText(second, pathOf('bbb1'))).toContain('777')
    expect(await has(p, second, pathOf('aaa5'))).toBe(false)
  })

  it.each([
    ['only stamped', 0, () => ({ updatedAt: 999 })],
    ['edited', 1, () => ({ updatedAt: 999, unitsPerEm: 2048 })],
  ])(
    'knows whether a project saved during the push was %s',
    async (label, syncDirty, patch) => {
      const p = await setup(`edge-project-${label}`)
      await p.setWidth('bbb1', 640)
      await p.send({}, async () => {
        const project = (await loadKumikoProjectRecord(p.projectId))!
        await saveKumikoProjectRecord({ ...project, ...patch() })
      })
      expect((await loadKumikoProjectRecord(p.projectId))?.syncDirty).toBe(
        syncDirty
      )
    }
  )

  it('moves a sent glyph in the order only when the user does', async () => {
    const p = await setup('edge-order')
    const orderIn = async (commit: string) =>
      [
        ...(await p.readText(commit, `${UFO}/lib.plist`)).matchAll(
          /<string>(\w+\d)<\/string>/g
        ),
      ].map((match) => match[1])
    await p.addGlyph('aaa2')
    expect(await orderIn(await p.send())).toEqual([
      'aaa1',
      'aaa2',
      'aaa5',
      'bbb1',
    ])
    await p.addGlyph('aaa3')
    expect(await orderIn(await p.send())).toEqual([
      'aaa1',
      'aaa2',
      'aaa3',
      'aaa5',
      'bbb1',
    ])
    const reordered = ['bbb1', 'aaa1', 'aaa5', 'aaa2', 'aaa3']
    await saveKumikoProjectRecord({
      ...(await loadKumikoProjectRecord(p.projectId))!,
      syncDirty: 1,
      glyphOrder: reordered,
    })
    expect(await orderIn(await p.send())).toEqual(reordered)
  })

  it('lists a renamed glyph once when it keeps its file', async () => {
    const p = await setup('edge-rename')
    await p.addGlyph('renamed', 'aaa5.glif')
    await p.deleteGlyph('aaa5')
    const sent = await p.send()
    const contents = await p.readText(sent, `${UFO}/glyphs/contents.plist`)
    expect(contents).toContain('<key>renamed</key>')
    expect(contents).not.toContain('<key>aaa5</key>')
    expect(await changesOf(p)).toEqual([])
  })
})

describe('taking in upstream changes', () => {
  it('does not put back a features file removed upstream', async () => {
    const p = await setup('edge-features')
    const path = `${UFO}/features.fea`
    await p.commitUpstream({
      [path]: 'feature liga { sub aaa1 by bbb1; } liga;\n',
    })
    await p.pull()
    await p.commitUpstream({ [path]: null })
    await p.pull()
    await p.addGlyph('aaa3')
    expect(await has(p, await p.send(), path)).toBe(false)
  })

  it('leaves an empty features file alone', async () => {
    const p = await setup('edge-empty-features', {
      files: { [`${UFO}/features.fea`]: '' },
    })
    await p.setWidth('bbb1', 640)
    expect(await p.changedPaths(p.base, await p.send())).toEqual([
      pathOf('bbb1'),
    ])
  })

  it('keeps upstream layers and designspace values', async () => {
    const layers = (names: string[][]) =>
      plist(
        `<array>${names.map((pair) => `<array>${pair.map((item) => `<string>${item}</string>`).join('')}</array>`).join('')}</array>`
      )
    const designspace = (maximum: number) =>
      `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="${maximum}"/></axes><sources><source filename="Font.ufo" name="Regular"><location><dimension name="Weight" xvalue="100"/></location></source></sources></designspace>`
    const known = [
      ['public.default', 'glyphs'],
      ['public.background', 'bg'],
    ]
    const p = await setup('edge-layers', {
      files: {
        [`${UFO}/layercontents.plist`]: layers(known),
        'F.designspace': designspace(700),
      },
      tweak: (project) => {
        project.sourceFormat = 'designspace'
        project.sourceData!.ufo!.designspacePath = 'F.designspace'
      },
    })
    await p.commitUpstream({
      [`${UFO}/layercontents.plist`]: layers([...known, ['sketch', 'sketch']]),
      [`${UFO}/sketch/contents.plist`]: listing(['aaa1']),
      [`${UFO}/sketch/aaa1.glif`]: glif('aaa1', 1),
      'F.designspace': designspace(900),
    })
    await p.pull()
    expect(
      (await loadKumikoProjectRecord(p.projectId))?.axes?.axes[0]?.maxValue
    ).toBe(900)

    await p.addGlyph('aaa3')
    const sent = await p.send()
    expect(await p.readText(sent, `${UFO}/layercontents.plist`)).toContain(
      'sketch'
    )
    expect(await p.readText(sent, 'F.designspace')).toBe(designspace(900))
  })

  it('keeps a glyph removed only from a layer it does not show', async () => {
    const sketch = `${UFO}/sketch`
    const p = await setup('edge-foreign-layer', {
      files: {
        [`${sketch}/contents.plist`]: listing(['aaa1']),
        [`${sketch}/aaa1.glif`]: glif('aaa1', 1),
      },
      tweak: (_project, ufo) => {
        ufo.layers.push({ layerId: 'sketch', glyphDir: 'sketch' })
      },
    })
    await p.setWidth('aaa1', 640)
    await p.commitUpstream({
      [`${sketch}/aaa1.glif`]: null,
      [`${sketch}/contents.plist`]: listing([]),
    })
    await p.pull()
    expect(await p.widthOf('aaa1')).toBe(640)
    const sent = await p.send()
    expect(await has(p, sent, `${sketch}/aaa1.glif`)).toBe(false)
    expect(await p.readText(sent, pathOf('aaa1'))).toContain('640')
  })

  it.each([
    ['unsent', false],
    ['sent', true],
  ])(
    'asks before deleting a glyph whose background has %s edits',
    async (_label, isSent) => {
      const p = await setup(`edge-background-${isSent}`)
      await p.setBackgroundWidth('aaa1', 111)
      if (isSent) {
        await p.send()
      }
      const background = `${UFO}/bg/aaa1.glif`
      await p.commitUpstream({
        [pathOf('aaa1')]: null,
        [background]: null,
        [`${UFO}/glyphs/contents.plist`]: listing(['aaa5', 'bbb1']),
        [`${UFO}/bg/contents.plist`]: listing([]),
      })
      expect((await p.report()).conflicts.map((entry) => entry.path)).toEqual(
        expect.arrayContaining([pathOf('aaa1'), background])
      )
      await p.pull()
      expect(await p.record('aaa1')).toBeTruthy()

      await p.pull({ [pathOf('aaa1')]: 'keepLocal', [background]: 'keepLocal' })
      const sent = await p.send()
      expect(await has(p, sent, pathOf('aaa1'))).toBe(true)
      expect(await p.readText(sent, background)).toContain('111')
      expect(await p.readText(sent, `${UFO}/glyphs/contents.plist`)).toContain(
        'aaa1'
      )
      expect(await changesOf(p)).toEqual([])
    }
  )

  it('keeping one lib value does not undo the others', async () => {
    const libWith = (first: string, second: string) =>
      plist(
        `<dict><key>k1</key><string>${first}</string><key>k2</key><string>${second}</string><key>public.glyphOrder</key><array>${NAMES.map((name) => `<string>${name}</string>`).join('')}</array></dict>`
      )
    const path = `${UFO}/lib.plist`
    const p = await setup('edge-lib', {
      files: { [path]: libWith('a', 'a') },
      tweak: (project, ufo) => {
        ufo.libExtra = { k1: 'mine', k2: 'a' }
        project.syncDirty = 1
      },
    })
    await p.commitUpstream({ [path]: libWith('theirs', 'theirs2') })
    await p.pull({ [path]: 'keepLocal' })
    const sent = await p.readText(await p.send(), path)
    expect(sent).toContain('mine')
    expect(sent).toContain('theirs2')
  })
})

describe('recovering', () => {
  it('can send again after the answer to a push was lost', async () => {
    const p = await setup('edge-lost-answer')
    await p.setWidth('bbb1', 640)
    const push = pushBranch.getMockImplementation()!
    pushBranch.mockImplementationOnce(async (input) => {
      await push(input)
      throw new Error('network')
    })
    await expect(p.send()).rejects.toThrow('network')
    const landed = heads.get(DRAFT)

    await p.setWidth('bbb1', 650)
    const sent = await p.send()
    const { commit } = await git.readCommit({
      fs: p.worktree.fs,
      dir: p.worktree.dir,
      oid: sent,
    })
    expect(commit.parent).toEqual([landed])
    expect(await p.readText(sent, pathOf('bbb1'))).toContain('650')
  })

  it('sends on top of a draft that only changed other files', async () => {
    const p = await setup('edge-readme')
    await p.setWidth('bbb1', 640)
    const draft = await p.send()
    const upstream = heads.get(UPSTREAM)!
    heads.set(DRAFT, await p.commitUpstream({ 'README.md': 'x' }, [draft]))
    heads.set(UPSTREAM, upstream)
    await p.setWidth('aaa5', 1)
    const sent = await p.send()
    expect(await p.readText(sent, 'README.md')).toBe('x')
    expect(await p.readText(sent, pathOf('aaa5'))).toContain('width="1"')
  })

  it('still refuses a draft holding glyph work it has not seen', async () => {
    const p = await setup('edge-moved-glyph')
    await p.setWidth('bbb1', 640)
    const draft = await p.send()
    const upstream = heads.get(UPSTREAM)!
    const moved = await p.commitUpstream(
      { [pathOf('aaa1')]: glif('aaa1', 900) },
      [draft]
    )
    heads.set(DRAFT, moved)
    heads.set(UPSTREAM, upstream)
    await p.setWidth('aaa5', 1)
    await expect(p.send()).rejects.toThrow('請先套用遠端更新')
    expect(heads.get(DRAFT)).toBe(moved)
  })

  it('repairs a draft an earlier version sent on work it never had', async () => {
    const p = await setup('edge-legacy')
    const upstream = await p.commitUpstream({
      [pathOf('aaa1')]: glif('aaa1', 900),
      [pathOf('ccc1')]: glif('ccc1', 700),
      [`${UFO}/glyphs/contents.plist`]: listing([...NAMES, 'ccc1']),
    })
    const legacy = await p.commitUpstream(
      {
        [pathOf('aaa1')]: glif('aaa1', 500),
        [pathOf('bbb1')]: glif('bbb1', 640),
      },
      [upstream]
    )
    heads.set(UPSTREAM, upstream)
    heads.set(DRAFT, legacy)
    await setHead(p, 'draft', legacy)
    await p.setWidth('bbb1', 640)
    await p.setProjectDirty(0)

    expect((await p.report()).remoteChanges.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([pathOf('aaa1'), pathOf('ccc1')])
    )
    await expect(p.send()).rejects.toThrow('舊版 Kumiko')

    await p.pull()
    const sent = await p.send()
    expect(
      (await p.changedPaths(upstream, sent)).filter((path) =>
        path.startsWith(`${UFO}/glyphs/`)
      )
    ).toEqual([pathOf('bbb1')])
    expect(heads.get(DRAFT)).toBe(sent)
  })

  it('leaves the project alone when a switch cannot be read', async () => {
    const p = await setup('edge-switch')
    const other = await p.commitUpstream({
      [pathOf('aaa1')]: glif('aaa1', 900),
      [pathOf('aaa5')]: '<glyph',
    })
    heads.set('contributor/repo:other', other)
    heads.set(UPSTREAM, p.base)
    await expect(
      switchGitProjectBranch({
        target: {
          projectId: p.projectId,
          repo: 'contributor/repo',
          branch: 'other',
        },
        store: p.store,
      })
    ).rejects.toThrow()
    expect(await p.widthOf('aaa1')).toBe(500)
    heads.set(UPSTREAM, other)
    expect(await changesOf(p)).toEqual([
      `remoteModified ${pathOf('aaa1')}`,
      `remoteModified ${pathOf('aaa5')}`,
    ])
  })

  it('asks about a deletion when the imported commit is gone', async () => {
    const p = await setup('edge-history', {
      tweak: (project) => {
        project.githubSource!.commitSha = 'f'.repeat(40)
      },
    })
    await p.deleteGlyph('aaa5')
    expect((await p.report()).conflicts.map((entry) => entry.path)).toContain(
      pathOf('aaa5')
    )
    await p.pull({ [pathOf('aaa5')]: 'keepLocal' })
    expect(await p.record('aaa5')).toBeFalsy()
    expect(await has(p, await p.send(), pathOf('aaa5'))).toBe(false)
  })

  it('refuses to update a draft other than the active one', async () => {
    const p = await setup('edge-other-draft')
    await p.setWidth('bbb1', 640)
    await p.send()
    await p.setWidth('aaa5', 1)
    await p.send({ pushBranch: 'second' })
    await expect(
      updateGitDraftFromUpstream({
        projectId: p.projectId,
        upstreamRepo: 'owner/repo',
        upstreamBranch: 'main',
        pushRepo: 'contributor/repo',
        pushBranch: 'draft',
        store: p.store,
      })
    ).rejects.toThrow('請先切換')
  })
})
