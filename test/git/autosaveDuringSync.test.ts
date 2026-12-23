import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { replaceOpenProject } from '@/features/common/glyphInspector/utils/reloadProject'
import { flushPendingDraft } from '@/lib/project/flushPendingDraft'
import * as repository from '@/lib/project/projectRepository'
import { loadKumikoProjectRecord } from '@/lib/project/kumikoProjectPersistence'
import { useStore } from '@/store'
import { buildCurrentDraftFlushInput } from '@/store/currentDraftFlush'
import { UFO, glif, lib, listing, setup } from './collaborationHarness'
import { resetRemote } from './fakeRemote'

vi.stubGlobal('self', { location: { origin: 'https://kumiko.test' } })
vi.mock('@/lib/git/remote', async (importOriginal) => {
  const { fetchRemoteBranch, pushBranch } = await import('./fakeRemote')
  return {
    ...(await importOriginal<typeof import('@/lib/git/remote')>()),
    fetchRemoteBranch,
    pushBranch,
  }
})
vi.mock('@/lib/project/draftSaveWorkerClient', async () => {
  const { saveDraftSnapshot } = await import('@/lib/project/draftSave')
  const { saveProjectUiState } = await import('@/lib/project/projectRepository')
  return {
    saveDraftSnapshotInWorker: saveDraftSnapshot,
    saveProjectUiStateInWorker: (input: {
      projectId: string
      projectUiState: never
    }) => saveProjectUiState(input.projectId, input.projectUiState),
  }
})

type Project = Awaited<ReturnType<typeof setup>>

const open = async (p: Project) => {
  const draft = (await repository.loadProjectDraftMetadata(p.projectId))!
  useStore.getState().loadProjectState(draft.id, draft.title, draft.fontData!)
}
const save = () => {
  const state = useStore.getState()
  return flushPendingDraft(
    buildCurrentDraftFlushInput({
      ...state,
      projectId: state.projectId!,
      fontData: state.fontData!,
    })
  )
}
const rename = (familyName: string) =>
  useStore.getState().updateFontInfo({ fontInfo: { familyName } as never })
const addUpstream = (p: Project) =>
  p.commitUpstream({
    [`${UFO}/lib.plist`]: lib(['aaa1', 'aaa3', 'aaa5', 'bbb1']),
    [`${UFO}/glyphs/contents.plist`]: listing(['aaa1', 'aaa3', 'aaa5', 'bbb1']),
    [`${UFO}/glyphs/aaa3.glif`]: glif('aaa3', 300),
  })
const orderOf = async (p: Project) =>
  (await loadKumikoProjectRecord(p.projectId))!.glyphOrder

beforeEach(() => {
  vi.restoreAllMocks()
  resetRemote()
})

describe('autosave while a sync replaces the project', () => {
  it('does not write the old project over what was pulled', async () => {
    const p = await setup('autosave-pull')
    await open(p)
    await addUpstream(p)
    let autosave: Promise<unknown> | undefined
    await replaceOpenProject(p.projectId, async () => {
      await p.pull()
      rename('Old')
      autosave = save()
      await Promise.race([
        autosave,
        new Promise((resolve) => setTimeout(resolve, 50)),
      ])
    })
    await autosave

    expect(await orderOf(p)).toContain('aaa3')
    expect((await loadKumikoProjectRecord(p.projectId))!.syncDirty).toBe(0)
    expect(useStore.getState().fontData!.glyphOrder).toContain('aaa3')
    expect(useStore.getState().isDirty).toBe(false)
  })

  it('lets a save already running finish first', async () => {
    const p = await setup('autosave-running')
    await open(p)
    await addUpstream(p)
    rename('Mine')
    const autosave = save()
    await replaceOpenProject(p.projectId, () => p.pull())
    await autosave

    const project = (await loadKumikoProjectRecord(p.projectId))!
    expect(project.fontInfo).toMatchObject({ familyName: 'Mine' })
    expect(project.glyphOrder).toContain('aaa3')
  })

  it('saves again afterwards, a failed sync included', async () => {
    const p = await setup('autosave-after')
    await open(p)
    await expect(
      replaceOpenProject(p.projectId, async () => {
        throw new Error('offline')
      })
    ).rejects.toThrow('offline')
    rename('Later')
    expect(await save()).toBe(true)
    expect(
      (await loadKumikoProjectRecord(p.projectId))!.fontInfo
    ).toMatchObject({ familyName: 'Later' })
  })

  it('still saves after pulling a glyph and lib named like outlines', async () => {
    const p = await setup('autosave-foreign-names')
    await open(p)
    const glyphIds = ['aaa1', 'aaa5', 'bbb1', 'points']
    await p.commitUpstream({
      [`${UFO}/lib.plist`]: lib(glyphIds).replace(
        '<dict>',
        '<dict><key>com.tool</key><dict><key>components</key><array/></dict>'
      ),
      [`${UFO}/glyphs/contents.plist`]: listing(glyphIds),
      [`${UFO}/glyphs/points.glif`]: glif('points', 300),
    })
    await replaceOpenProject(p.projectId, () => p.pull())
    expect(await orderOf(p)).toContain('points')
    useStore.getState().deleteGlyphs(['aaa5'])
    rename('Later')

    expect(await save()).toBe(true)
    expect(await orderOf(p)).not.toContain('aaa5')
    expect(
      (await loadKumikoProjectRecord(p.projectId))!.fontInfo
    ).toMatchObject({ familyName: 'Later' })
  })

  it('closes the project when the new content cannot be loaded', async () => {
    const p = await setup('autosave-unreadable')
    await open(p)
    await addUpstream(p)
    vi.spyOn(repository, 'loadProjectDraftMetadata').mockRejectedValue(
      new Error('unreadable')
    )
    await expect(
      replaceOpenProject(p.projectId, () => p.pull())
    ).rejects.toThrow('unreadable')
    expect(useStore.getState().projectId).toBeNull()
    expect(await orderOf(p)).toContain('aaa3')
  })
})
