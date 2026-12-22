import git from 'isomorphic-git'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import {
  readTreeOids,
  writeTextBlob,
  writeTreeFrom,
} from '@/lib/git/commitTree'
import { suspendContentHead } from '@/lib/git/contentHead'
import {
  applyGitRemoteChanges,
  commitAndPushProject,
  markGitCommitSynced,
  switchGitProjectBranch,
} from '@/lib/git/gitSync'
import { openGitWorktree } from '@/lib/git/worktree'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import {
  listKumikoGlyphRecordsForProject,
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import { listing, plist } from './collaborationHarness'
import { heads } from './fakeRemote'
import { createMemoryFileStore } from './memoryFileStore'

export const MASTERS = ['Light.ufo', 'Bold.ufo']
export const NAMES = ['A', 'B', 'C', 'D']
const author = { name: 'Upstream', email: 'upstream@example.test' }

export const glif = (name: string, width: number) =>
  `<?xml version='1.0' encoding='UTF-8'?>
<glyph name="${name}" format="2">
  <advance width="${width}"/>
  <outline>
    <contour>
      <point x="0" y="0" type="line"/>
      <point x="${width}" y="0" type="line"/>
      <point x="0" y="${width}" type="line"/>
    </contour>
  </outline>
</glyph>
`
export const lib = (names: string[], production: Record<string, string> = {}) =>
  plist(
    `<dict><key>public.glyphOrder</key><array>${names.map((name) => `<string>${name}</string>`).join('')}</array><key>public.postscriptNames</key><dict>${Object.entries(
      production
    )
      .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
      .join('')}</dict></dict>`
  )
export const fileMap = (files: Record<string, string>) =>
  plist(
    `<dict>${Object.entries(files)
      .map(([name, file]) => `<key>${name}</key><string>${file}</string>`)
      .join('')}</dict>`
  )
export const fontinfo = (ascender: number, style: string) =>
  plist(
    `<dict><key>unitsPerEm</key><integer>1000</integer><key>ascender</key><integer>${ascender}</integer><key>styleName</key><string>${style}</string></dict>`
  )
export const designspace = (maximum: number) =>
  `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="${maximum}"/></axes><sources><source filename="Light.ufo" name="Light"><location><dimension name="Weight" xvalue="100"/></location></source><source filename="Bold.ufo" name="Bold"><location><dimension name="Weight" xvalue="700"/></location></source></sources></designspace>`
export const layercontents = plist(
  '<array><array><string>public.default</string><string>glyphs</string></array><array><string>public.background</string><string>bg</string></array></array>'
)

export const BASE: Record<string, string> = {
  'Font.designspace': designspace(700),
  ...Object.fromEntries(
    MASTERS.flatMap((ufo, master) => [
      [
        `${ufo}/metainfo.plist`,
        plist('<dict><key>formatVersion</key><integer>3</integer></dict>'),
      ],
      [`${ufo}/fontinfo.plist`, fontinfo(880, ufo.replace('.ufo', ''))],
      [`${ufo}/lib.plist`, lib(NAMES, { D: 'D.prod' })],
      [`${ufo}/layercontents.plist`, layercontents],
      [`${ufo}/glyphs/contents.plist`, listing(NAMES)],
      ...NAMES.map((name) => [
        `${ufo}/glyphs/${name}.glif`,
        glif(name, 500 + master * 100),
      ]),
      [`${ufo}/bg/contents.plist`, listing(['A', 'B'])],
      [`${ufo}/bg/A.glif`, glif('A', 50)],
      [`${ufo}/bg/B.glif`, glif('B', 50)],
    ])
  ),
}

export type Changes = Record<string, string | null>
export const inBoth = (path: string, text: (master: number) => string | null) =>
  Object.fromEntries(
    MASTERS.map((ufo, master) => [`${ufo}/${path}`, text(master)])
  )

export const setup = async (
  projectId: string,
  changes: Changes,
  files: Changes = BASE
) => {
  const original = Object.fromEntries(
    Object.entries(files).filter(
      (entry): entry is [string, string] => entry[1] !== null
    )
  )
  const store = createMemoryFileStore()
  const worktree = await openGitWorktree({ projectId, store })
  const commit = async (files: Changes, parent: string | null) => {
    const oids = new Map<string, string | null>()
    for (const [path, text] of Object.entries(files)) {
      oids.set(path, text === null ? null : await writeTextBlob(worktree, text))
    }
    return git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'commit',
      author: { ...author, timestamp: 1, timezoneOffset: 0 },
      tree: await writeTreeFrom(worktree, parent, oids),
      parent: parent ? [parent] : [],
      noUpdateBranch: true,
    })
  }
  const base = await commit(original, null)
  heads.set('owner/repo:main', base)
  heads.set('owner/repo:other', await commit(changes, base))

  const imported = await importUfoWorkspaceEntries(
    Object.entries(original).map(([relativePath, text]) => ({
      relativePath,
      text,
    })),
    { title: 'Font', sourceFolderName: 'repo' } as never
  )
  await saveProjectDraft({
    id: projectId,
    title: 'Font',
    lastModified: 1,
    createdAt: 1,
    updatedAt: 1,
    sourceName: 'repo',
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
    fontData: imported.fontData,
    projectMetadata: imported.projectMetadata,
    projectSourceData: imported.projectSourceData,
    projectSourceFormat: imported.projectSourceFormat,
    projectRoundTripFormat: 'ufo',
    projectGlyphsPackage: null,
  })
  for (const glyph of await listKumikoGlyphRecordsForProject(projectId)) {
    await saveKumikoGlyphRecord({ ...glyph, syncDirty: 0, exportDirty: 0 })
  }
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord(projectId))!,
    syncDirty: 0,
  })

  const switchTo = async (branch: string, isFull: boolean) => {
    if (isFull) {
      // Nothing vouches for the records then, so every glyph is read again.
      await suspendContentHead(worktree, base)
    }
    await switchGitProjectBranch({
      target: { projectId, repo: 'owner/repo', branch },
      store,
    })
  }
  const glyphs = async () =>
    new Map(
      (await listKumikoGlyphRecordsForProject(projectId)).map((glyph) => [
        glyph.glyphId,
        glyph,
      ])
    )
  // Bookkeeping that says when or from what text a record was read.
  const content = async () => {
    const dropped = new Set([
      'projectId',
      'updatedAt',
      'syncedAt',
      'exportedDigest',
      'syncedDigest',
      'remoteBlobSha',
      'remoteBlobShaByUfoId',
      'dirty',
    ])
    return JSON.parse(
      JSON.stringify(
        {
          project: await loadKumikoProjectRecord(projectId),
          glyphs: Object.fromEntries([...(await glyphs())].sort()),
        },
        (key, value) =>
          dropped.has(key) || value === null
            ? undefined
            : typeof value === 'string'
              ? value.replaceAll(projectId, 'project')
              : value
      )
    )
  }
  // What the user sees, without where or when it was read from.
  const summary = async () => {
    const project = (await loadKumikoProjectRecord(projectId))!
    return {
      order: project.glyphOrder,
      contents: project.sourceData?.ufo?.ufos?.map((ufo) => [
        ufo.contents,
        ufo.backgroundContents,
      ]),
      glyphs: Object.fromEntries(
        [...(await glyphs())].sort().map(([name, glyph]) => [
          name,
          {
            production: glyph.production ?? null,
            unicodes: glyph.unicodes,
            layers: Object.fromEntries(
              Object.entries(glyph.layers)
                .sort()
                .map(([id, layer]) => [
                  id,
                  {
                    metrics: layer.metrics,
                    paths: layer.paths,
                    components: layer.componentRefs,
                    background: layer.background && {
                      metrics: layer.background.metrics,
                      paths: layer.background.paths,
                    },
                  },
                ])
            ),
          },
        ])
      ),
    }
  }
  const forgetBackgroundNames = async () => {
    const project = (await loadKumikoProjectRecord(projectId))!
    for (const ufo of project.sourceData!.ufo!.ufos!) {
      delete ufo.backgroundContents
    }
    await saveKumikoProjectRecord(project)
  }
  const setWidth = async (name: string, master: string, width: number) => {
    const glyph = (await glyphs()).get(name)!
    const layer = glyph.layers[master]!
    await saveKumikoGlyphRecord({
      ...glyph,
      updatedAt: glyph.updatedAt + 1,
      syncDirty: 1,
      layers: {
        ...glyph.layers,
        [master]: {
          ...layer,
          metrics: {
            ...layer.metrics,
            width,
            rsb: layer.metrics.rsb + width - layer.metrics.width,
          },
        },
      },
    })
  }
  const pull = (resolutions?: Record<string, SyncConflictResolution>) => {
    const remoteHeadSha = heads.get('owner/repo:main')!
    return applyGitRemoteChanges({
      projectId,
      remoteHeadSha,
      resolutions,
      store,
      report: {
        target: { owner: 'owner', repo: 'repo', ref: 'main' },
        remoteHeadSha,
        remoteTreeTruncated: false,
        entries: [],
        conflicts: [],
        remoteChanges: [],
        localChanges: [],
        isUpToDate: false,
      },
    })
  }
  const send = async (excludePaths: string[] = []) => {
    const result = await commitAndPushProject({
      projectId,
      pushRepo: 'contributor/repo',
      pushBranch: 'draft',
      baseRepo: 'owner/repo',
      baseBranch: 'main',
      message: 'Update',
      author,
      excludePaths,
      store,
    })
    await markGitCommitSynced({ projectId, ...result })
    return result.commitSha
  }
  const filesAt = async (sha: string) => {
    const files: Record<string, string> = {}
    for (const [path, oid] of await readTreeOids(worktree, sha)) {
      const { blob } = await git.readBlob({
        fs: worktree.fs,
        dir: worktree.dir,
        oid,
      })
      files[path] = new TextDecoder().decode(blob)
    }
    return files
  }
  return {
    switchTo,
    glyphs,
    content,
    summary,
    forgetBackgroundNames,
    setWidth,
    pull,
    send,
    filesAt,
    worktree,
    store,
    commit,
    base,
  }
}

let imports = 0
// What importing these files from scratch gives.
export const summaryOfImport = async (files: Changes) => {
  const saved = new Map(heads)
  imports += 1
  const { summary } = await setup(`import-${imports}`, {}, files)
  saved.forEach((sha, key) => heads.set(key, sha))
  return summary()
}
