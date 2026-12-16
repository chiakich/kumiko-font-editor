import git from 'isomorphic-git'
import { defaultFontSource } from '@/lib/fontFormats/fontInfoSettings'
import {
  applyGitRemoteChanges,
  buildGitSyncReport,
  commitAndPushProject,
  markGitCommitSynced,
} from '@/lib/git/gitSync'
import { openGitWorktree } from '@/lib/git/worktree'
import {
  readTreeOids,
  writeTextBlob,
  writeTreeFrom,
} from '@/lib/git/commitTree'
import type { KumikoProjectUfoSource } from '@/lib/github/sync/kumikoUfoSync'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import {
  deleteKumikoGlyphRecordBatch,
  loadKumikoGlyphRecord,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import { heads } from './fakeRemote'
import { createMemoryFileStore } from './memoryFileStore'

export const UFO = 'Font.ufo'
export const UPSTREAM = 'owner/repo:main'
const author = { name: 'Contributor', email: 'contributor@example.test' }

export const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${body}
</plist>
`
export const listing = (names: string[]) =>
  plist(
    `<dict>${names.map((name) => `<key>${name}</key><string>${name}.glif</string>`).join('')}</dict>`
  )
export const lib = (names: string[]) =>
  plist(
    `<dict><key>public.glyphOrder</key><array>${names.map((name) => `<string>${name}</string>`).join('')}</array></dict>`
  )
export const glif = (name: string, width: number) =>
  `<?xml version='1.0' encoding='UTF-8'?>
<glyph name="${name}" format="2">
  <advance width="${width}"/>
  <outline>
  </outline>
</glyph>
`

export const NAMES = ['aaa1', 'aaa5', 'bbb1']

export const setup = async (
  projectId: string,
  options: {
    files?: Record<string, string>
    tweak?: (project: KumikoProjectRecord, ufo: KumikoProjectUfoSource) => void
  } = {}
) => {
  const store = createMemoryFileStore()
  const worktree = await openGitWorktree({ projectId, store })

  // A commit someone else merged, optionally on top of one of ours.
  const commitUpstream = async (
    files: Record<string, string | null>,
    parents = heads.has(UPSTREAM) ? [heads.get(UPSTREAM)!] : []
  ) => {
    const changes = new Map<string, string | null>()
    for (const [path, text] of Object.entries(files)) {
      changes.set(
        path,
        text === null ? null : await writeTextBlob(worktree, text)
      )
    }
    const sha = await git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'upstream',
      author,
      tree: await writeTreeFrom(worktree, parents[0] ?? null, changes),
      parent: parents,
      noUpdateBranch: true,
    })
    heads.set(UPSTREAM, sha)
    return sha
  }

  const base = await commitUpstream({
    'README.md': '# Font\n',
    [`${UFO}/lib.plist`]: lib(NAMES),
    [`${UFO}/glyphs/contents.plist`]: listing(NAMES),
    ...Object.fromEntries(
      NAMES.map((name) => [`${UFO}/glyphs/${name}.glif`, glif(name, 500)])
    ),
    [`${UFO}/bg/contents.plist`]: listing(['aaa1']),
    [`${UFO}/bg/aaa1.glif`]: glif('aaa1', 100),
    ...options.files,
  })

  const layer = (width: number) => ({
    paths: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: { width, lsb: 0, rsb: width },
  })
  const glyph = (id: string, hasBackground = false) => ({
    id,
    name: id,
    unicodes: [],
    // A single-UFO import keys its layer by UFO id, not by UFO layer name.
    activeLayerId: UFO,
    layerOrder: [UFO],
    layers: {
      [UFO]: {
        id: UFO,
        name: 'Regular',
        type: 'master' as const,
        associatedMasterId: UFO,
        ...layer(500),
        background: hasBackground ? layer(100) : null,
      },
    },
  })

  await saveProjectDraft({
    id: projectId,
    title: 'Font',
    lastModified: 1,
    createdAt: 1,
    updatedAt: 1,
    sourceName: UFO,
    sourceType: 'github',
    githubSource: {
      owner: 'owner',
      repo: 'repo',
      ref: 'main',
      defaultBranch: 'main',
      repoUrl: 'https://github.com/owner/repo',
      zipballUrl: 'https://codeload.github.com/owner/repo/zip/main',
      archiveRoot: 'repo-main',
      commitSha: base,
    },
    fontData: {
      sources: { [UFO]: defaultFontSource(UFO, 'Regular') },
      glyphOrder: [...NAMES],
      glyphs: Object.fromEntries(
        NAMES.map((name) => [name, glyph(name, name === 'aaa1')])
      ),
    },
    projectMetadata: null,
    projectSourceData: {
      ufo: {
        designspace: null,
        designspacePath: null,
        lastSync: null,
        ufos: [
          {
            ufoId: UFO,
            relativePath: UFO,
            defaultLayerId: 'public.default',
            layers: [
              { layerId: 'public.default', glyphDir: 'glyphs' },
              { layerId: 'public.background', glyphDir: 'bg' },
            ],
            contents: Object.fromEntries(
              NAMES.map((name) => [name, `${name}.glif`])
            ),
            glyphOrder: [...NAMES],
            metainfo: {},
            fontinfoExtra: {},
            libExtra: {},
            groupsExtra: {},
            kerningExtra: {},
          },
        ],
      },
    },
    projectSourceFormat: 'ufo',
    projectRoundTripFormat: 'ufo',
    projectGlyphsPackage: null,
  })
  for (const name of NAMES) {
    const record = await loadKumikoGlyphRecord(
      makeKumikoGlyphKey(projectId, name)
    )
    await saveKumikoGlyphRecord({ ...record!, syncDirty: 0 })
  }
  const setProjectDirty = async (syncDirty: 0 | 1, added?: string) => {
    const project = await loadKumikoProjectRecord(projectId)
    await saveKumikoProjectRecord({
      ...project!,
      syncDirty,
      glyphOrder: added ? [...project!.glyphOrder, added] : project!.glyphOrder,
    })
  }
  await setProjectDirty(0)
  if (options.tweak) {
    const project = (await loadKumikoProjectRecord(projectId))!
    options.tweak(project, project.sourceData!.ufo!.ufos![0]!)
    await saveKumikoProjectRecord(project)
  }

  const record = (name: string) =>
    loadKumikoGlyphRecord(makeKumikoGlyphKey(projectId, name))
  const widthOf = async (name: string) =>
    (await record(name))?.layers[UFO]?.metrics.width
  const setWidth = async (name: string, width: number) => {
    const current = (await record(name))!
    await saveKumikoGlyphRecord({
      ...current,
      updatedAt: current.updatedAt + 1,
      syncDirty: 1,
      layers: {
        [UFO]: {
          ...current.layers[UFO]!,
          metrics: { width, lsb: 0, rsb: width },
        },
      },
    })
  }
  const addGlyph = async (name: string, fileName?: string) => {
    const template = (await record('bbb1'))!
    await saveKumikoGlyphRecord({
      ...template,
      projectId,
      glyphId: name,
      name,
      syncDirty: 1,
      sourceData: fileName ? { ufo: { fileName } } : undefined,
      layers: { [UFO]: { ...template.layers[UFO]!, sourceData: undefined } },
    })
    await setProjectDirty(1, name)
  }

  const setBackgroundWidth = async (name: string, width: number) => {
    const current = (await record(name))!
    const currentLayer = current.layers[UFO]!
    await saveKumikoGlyphRecord({
      ...current,
      syncDirty: 1,
      layers: {
        [UFO]: {
          ...currentLayer,
          background: {
            ...currentLayer.background!,
            metrics: { width, lsb: 0, rsb: width },
          },
        },
      },
    })
  }
  const deleteGlyph = async (name: string) => {
    await deleteKumikoGlyphRecordBatch([makeKumikoGlyphKey(projectId, name)])
    const project = (await loadKumikoProjectRecord(projectId))!
    await saveKumikoProjectRecord({
      ...project,
      syncDirty: 1,
      glyphOrder: project.glyphOrder.filter((id) => id !== name),
    })
  }

  const report = () =>
    buildGitSyncReport({
      target: { projectId, repo: 'owner/repo', branch: 'main' },
      store,
    })
  const pull = async (
    resolutions?: Record<string, SyncConflictResolution>,
    fromStore = store
  ) =>
    applyGitRemoteChanges({
      projectId,
      remoteHeadSha: heads.get(UPSTREAM)!,
      resolutions,
      store: fromStore,
      report: {
        target: { owner: 'owner', repo: 'repo', ref: 'main' },
        remoteHeadSha: heads.get(UPSTREAM)!,
        remoteTreeTruncated: false,
        entries: [],
        conflicts: [],
        remoteChanges: [],
        localChanges: [],
        isUpToDate: false,
      },
    })
  const send = async (
    overrides: Partial<Parameters<typeof commitAndPushProject>[0]> = {},
    whilePushing = async () => {}
  ) => {
    const result = await commitAndPushProject({
      projectId,
      pushRepo: 'contributor/repo',
      pushBranch: 'draft',
      baseRepo: 'owner/repo',
      baseBranch: 'main',
      message: 'Update',
      author,
      store,
      ...overrides,
    })
    await whilePushing()
    await markGitCommitSynced({ projectId, ...result })
    return result.commitSha
  }
  const changedPaths = async (from: string, to: string) => {
    const [before, after] = await Promise.all([
      readTreeOids(worktree, from),
      readTreeOids(worktree, to),
    ])
    return [...new Set([...before.keys(), ...after.keys()])]
      .filter((path) => before.get(path) !== after.get(path))
      .sort()
  }
  const readText = async (commit: string, path: string) => {
    const { blob } = await git.readBlob({
      fs: worktree.fs,
      dir: worktree.dir,
      oid: commit,
      filepath: path,
    })
    return new TextDecoder().decode(blob)
  }
  return {
    addGlyph,
    base,
    changedPaths,
    commitUpstream,
    deleteGlyph,
    projectId,
    pull,
    readText,
    record,
    report,
    send,
    setBackgroundWidth,
    setProjectDirty,
    setWidth,
    store,
    widthOf,
    worktree,
  }
}
