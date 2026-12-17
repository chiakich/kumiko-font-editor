import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reloadProjectFromPersistence } from '@/features/common/glyphInspector/utils/reloadProject'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import { loadProjectDraftMetadata } from '@/lib/project/projectRepository'
import { useStore } from '@/store'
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
import { UFO, glif, lib, listing, plist, setup } from './collaborationHarness'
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

describe('leaving font settings alone', () => {
  // The same fields a real import fills in, which the harness leaves out.
  const setupImported = async (id: string, designspace?: string) => {
    const files = {
      ...(designspace ? { 'F.designspace': designspace } : {}),
      [`${UFO}/metainfo.plist`]: plist(
        '<dict><key>formatVersion</key><integer>3</integer></dict>'
      ),
      [`${UFO}/fontinfo.plist`]: plist(
        '<dict><key>ascender</key><integer>880</integer><key>styleName</key><string>Regular</string><key>unitsPerEm</key><integer>1000</integer></dict>'
      ),
    }
    const imported = await importUfoWorkspaceEntries(
      Object.entries({
        ...files,
        [`${UFO}/lib.plist`]: lib(['aaa1', 'aaa5', 'bbb1']),
        [`${UFO}/glyphs/contents.plist`]: listing(['aaa1']),
        [`${UFO}/glyphs/aaa1.glif`]: glif('aaa1', 500),
      }).map(([relativePath, text]) => ({ relativePath, text })),
      { title: 'Font', sourceFolderName: 'repo' } as never
    )
    const { fontData } = imported
    const p = await setup(id, {
      files,
      tweak: (project, ufo) => {
        ufo.ufoId = imported.metadataRecords[0]!.ufoId
        project.sourceFormat = imported.projectSourceFormat
        project.sourceData!.ufo!.designspacePath =
          imported.projectSourceData.ufo!.designspacePath
        Object.assign(project, {
          axes: fontData.axes,
          fontInfo: fontData.fontInfo,
          unitsPerEm: fontData.unitsPerEm,
          sources: fontData.sources,
          exportInstances: fontData.exportInstances,
          statusDefinitions: fontData.statusDefinitions,
          settings: fontData.settings,
        })
      },
    })
    return p
  }
  const libChange = async (p: Project, sent: string) =>
    (await p.changedPaths(p.base, sent)).includes(LIB)

  it('does not offer the project after a glyph was held back', async () => {
    const p = await setupImported('settings-held-back')
    await p.setWidth('aaa5', 640)
    await p.setWidth('bbb1', 640)
    await p.send({ excludeGlyphIds: ['bbb1'] })
    expect((await projectOf(p)).syncDirty).toBe(0)
    expect((await p.record('bbb1'))?.syncDirty).toBe(1)
    expect(await libChange(p, await p.send())).toBe(false)
  })

  it('adds only the name when a glyph is added', async () => {
    const p = await setupImported('settings-added')
    expect((await projectOf(p)).settings).toBeTruthy()
    await p.addGlyph('aaa3')
    const text = await p.readText(await p.send(), LIB)
    expect(text).toContain('aaa3')
    expect(text).not.toContain('com.kumiko')
    expect(text).not.toContain('fontra')
  })

  it('does the same for a font with a designspace', async () => {
    const p = await setupImported(
      'settings-designspace',
      '<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="700"/></axes><sources><source filename="Font.ufo" name="Regular"><location><dimension name="Weight" xvalue="100"/></location></source></sources><instances><instance name="Bold" stylename="Bold"><location><dimension name="Weight" xvalue="700"/></location></instance></instances></designspace>'
    )
    expect((await projectOf(p)).exportInstances).toHaveLength(1)
    await p.addGlyph('aaa3')
    const text = await p.readText(await p.send(), LIB)
    expect(text).toContain('aaa3')
    expect(text).not.toContain('com.kumiko')
  })

  it('still sends a setting the user changed', async () => {
    const p = await setupImported('settings-changed')
    const { settings } = await projectOf(p)
    await patchProject(p, { settings: { ...settings!, notes: 'hello' } })
    expect(await p.readText(await p.send(), LIB)).toContain('hello')
  })

  it('remembers a held-back production name', async () => {
    const p = await setupImported('settings-production')
    await saveKumikoGlyphRecord({
      ...(await p.record('bbb1'))!,
      production: 'new.name',
      syncDirty: 1,
    })
    await p.setWidth('aaa5', 640)
    // Only creating a glyph sets this name, and that marks the project too.
    await p.setProjectDirty(1)
    await p.send({ excludeGlyphIds: ['bbb1'] })
    expect(await p.readText(await p.send(), LIB)).toContain('new.name')
  })
})

describe('reloading what a sync stored', () => {
  it('stays on the glyph being edited and drops the old undo steps', async () => {
    const p = await setup('reload-editor')
    const open = (await loadProjectDraftMetadata(p.projectId))!
    const store = useStore.getState()
    store.loadProjectState(open.id, open.title, open.fontData!)
    store.setSelectedGlyphId('bbb1')
    useStore.setState({
      workspaceView: 'editor',
      editorGlyphIds: ['aaa1', 'bbb1'],
      editorActiveGlyphIndex: 1,
    })
    await p.setWidth('bbb1', 700)
    await reloadProjectFromPersistence(p.projectId)
    const after = useStore.getState()
    expect(after).toMatchObject({
      workspaceView: 'editor',
      editorGlyphIds: ['aaa1', 'bbb1'],
      editorActiveGlyphIndex: 1,
      selectedGlyphId: 'bbb1',
    })
    expect(after.fontData!.glyphs.bbb1!.layers![UFO]!.metrics.width).toBe(700)
    expect(useStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('opens the overview when an open glyph is gone', async () => {
    const p = await setup('reload-gone')
    const open = (await loadProjectDraftMetadata(p.projectId))!
    useStore.getState().loadProjectState(open.id, open.title, open.fontData!)
    useStore.setState({ workspaceView: 'editor', editorGlyphIds: ['aaa5'] })
    await p.deleteGlyph('aaa5')
    await reloadProjectFromPersistence(p.projectId)
    expect(useStore.getState().workspaceView).toBe('overview')
  })

  it('leaves another open project alone', async () => {
    const p = await setup('reload-other')
    useStore.setState({ projectId: 'something-else' })
    await reloadProjectFromPersistence(p.projectId)
    expect(useStore.getState().projectId).toBe('something-else')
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
