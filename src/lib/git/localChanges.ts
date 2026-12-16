import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import { parseXmlPlist, serializeXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { isUfoBackgroundLayer } from '@/lib/fontFormats/ufoFormat'
import {
  listUfoTreePaths,
  materializeUfoTree,
} from '@/lib/fontFormats/ufoMaterialize'
import { writeTextBlob } from '@/lib/git/commitTree'
import type { ContentHead } from '@/lib/git/contentHead'
import {
  asPlistDict,
  isSamePlistValue,
  mergePlistDict,
  mergeUfoLib,
} from '@/lib/git/derivedPlistMerge'
import { buildProjectAdapters } from '@/lib/git/projectAdapters'
import type { GitWorktree } from '@/lib/git/worktree'
import {
  buildKumikoUfoExportManifest,
  type KumikoUfoExportManifestUfo,
} from '@/lib/github/sync/ufoExportManifest'
import { listSyncDirtyKumikoGlyphIds } from '@/lib/project/kumikoProjectPersistence'

export interface LocalChanges {
  // Paths whose content differs from the head: blob OID, or null once deleted.
  oids: Map<string, string | null>
  writtenPaths: string[]
  excludedPaths: string[]
}

export const readPlistDict = async (
  worktree: GitWorktree,
  oid: string | undefined
) =>
  oid
    ? asPlistDict(
        parseXmlPlist(
          new TextDecoder().decode(
            (await git.readBlob({ fs: worktree.fs, dir: worktree.dir, oid }))
              .blob
          )
        )
      )
    : {}

const asNames = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []

// The unsent part of the project, as the exact edits a commit on top of the
// head would make. The report and the commit both read this, so what the user
// is shown is what gets sent.
export const collectLocalChanges = async (input: {
  worktree: GitWorktree
  projectId: string
  head: ContentHead
  headOids: ReadonlyMap<string, string>
  excludePaths?: readonly string[]
  excludeGlyphIds?: readonly string[]
}): Promise<LocalChanges> => {
  const { worktree, projectId, headOids } = input
  const manifest = await buildKumikoUfoExportManifest(projectId)
  const adapters = await buildProjectAdapters(projectId)
  const dirtyGlyphIds = new Set(await listSyncDirtyKumikoGlyphIds(projectId))
  const scope = input.head.isTrusted ? 'dirty' : 'all'
  const oids = new Map<string, string | null>()
  const derivedTexts = new Map<string, string>()
  const libPaths = new Set(
    manifest.ufos.map((ufo) => `${ufo.metadata.relativePath}/lib.plist`)
  )

  const materializedPaths = new Set<string>()
  for await (const file of materializeUfoTree({ projectId, scope, manifest })) {
    materializedPaths.add(file.path)
    if (file.path.endsWith('/contents.plist') || libPaths.has(file.path)) {
      derivedTexts.set(file.path, file.text)
      continue
    }
    const { oid } = await git.hashBlob({ object: file.text })
    if (headOids.get(file.path) !== oid) {
      oids.set(file.path, await writeTextBlob(worktree, file.text))
    }
  }

  // Layers Kumiko cannot represent are not its files to remove or rewrite.
  const isProjectedLayer = (
    ufo: KumikoUfoExportManifestUfo,
    layer: KumikoUfoExportManifestUfo['defaultLayer']
  ) =>
    layer.layerId === ufo.defaultLayer.layerId ||
    isUfoBackgroundLayer(layer, ufo.defaultLayer)
  const foreignLayerDirs = manifest.ufos.flatMap((ufo) =>
    ufo.metadata.layers
      .filter((layer) => !isProjectedLayer(ufo, layer))
      .map((layer) => `${ufo.metadata.relativePath}/${layer.glyphDir}/`)
  )
  const expected = new Set(await listUfoTreePaths(projectId, manifest))
  for (const path of headOids.keys()) {
    if (
      !expected.has(path) &&
      !foreignLayerDirs.some((dir) => path.startsWith(dir)) &&
      adapters.some((adapter) => adapter.canRemovePath(path))
    ) {
      materializedPaths.add(path)
      oids.set(path, null)
    }
  }

  const excluded = new Set(input.excludePaths ?? [])
  const excludedGlyphIds = new Set(input.excludeGlyphIds ?? [])
  const glyphNameOf = (path: string) => {
    for (const adapter of adapters) {
      const entity = adapter.entityOwning(path)
      if (entity?.kind === 'glyph') {
        return entity.name
      }
    }
    return null
  }
  // Only paths this send would have touched count as held back.
  const excludedPaths: string[] = []
  const heldBackNames = new Set(excludedGlyphIds)
  for (const path of materializedPaths) {
    const glyphName = glyphNameOf(path)
    if (
      !excluded.has(path) &&
      !(glyphName !== null && excludedGlyphIds.has(glyphName))
    ) {
      continue
    }
    if (path.endsWith('/contents.plist')) {
      continue
    }
    excludedPaths.push(path)
    oids.delete(path)
    if (glyphName !== null) {
      heldBackNames.add(glyphName)
    }
  }
  const removedNames = new Set<string>()
  for (const [path, oid] of oids) {
    const glyphName = oid === null ? glyphNameOf(path) : null
    if (glyphName !== null && !expected.has(path)) {
      removedNames.add(glyphName)
    }
  }

  const existsAfter = (path: string) =>
    oids.has(path) ? oids.get(path) !== null : headOids.has(path)
  const setDerived = async (
    path: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    ufo: KumikoUfoExportManifestUfo
  ) => {
    if (headOids.has(path) && isSamePlistValue(before, after)) {
      return
    }
    const oid = await writeTextBlob(
      worktree,
      serializeXmlPlist(after, ufo.metadata.textStyle)
    )
    if (headOids.get(path) !== oid) {
      oids.set(path, oid)
    }
  }

  for (const ufo of manifest.ufos) {
    const ufoDir = ufo.metadata.relativePath
    let defaultContents: Record<string, unknown> = {}

    for (const layer of ufo.metadata.layers) {
      const layerDir = `${ufoDir}/${layer.glyphDir}`
      const path = `${layerDir}/contents.plist`
      const text = derivedTexts.get(path)
      if (
        text === undefined ||
        (headOids.has(path) && !isProjectedLayer(ufo, layer))
      ) {
        continue
      }
      const before = await readPlistDict(worktree, headOids.get(path))
      // The listing follows the files this commit ends up with, so a held-back
      // glyph or one Kumiko does not know is never listed wrongly.
      const desired: Record<string, unknown> = Object.fromEntries(
        Object.entries(before).filter(
          ([, fileName]) => oids.get(`${layerDir}/${fileName}`) !== null
        )
      )
      for (const [name, fileName] of Object.entries(
        asPlistDict(parseXmlPlist(text))
      )) {
        if (existsAfter(`${layerDir}/${fileName}`)) {
          desired[name] = fileName
        }
      }
      const { value } = mergePlistDict(before, desired, before)
      if (layer.layerId === ufo.defaultLayer.layerId) {
        defaultContents = value
      }
      await setDerived(path, before, value, ufo)
    }

    const libPath = `${ufoDir}/lib.plist`
    const libText = derivedTexts.get(libPath)
    if (libText === undefined || excludedPaths.includes(libPath)) {
      continue
    }
    const before = await readPlistDict(worktree, headOids.get(libPath))
    const local = asPlistDict(parseXmlPlist(libText))
    const beforeOrder = asNames(before['public.glyphOrder'])
    const beforeOrderSet = new Set(beforeOrder)
    const localOrder = asNames(local['public.glyphOrder']).filter(
      (name) => beforeOrderSet.has(name) || name in defaultContents
    )
    const localOrderSet = new Set(localOrder)
    // Names Kumiko does not know but the tree still lists stay where they are.
    const knownOrder = beforeOrder.filter(
      (name) => localOrderSet.has(name) || !(name in defaultContents)
    )

    const beforeNames = asPlistDict(before['public.postscriptNames'])
    const localNames = asPlistDict(local['public.postscriptNames'])
    const nextNames = { ...beforeNames }
    const touchedNames = input.head.isTrusted
      ? [...dirtyGlyphIds, ...removedNames]
      : [...Object.keys(localNames), ...removedNames]
    for (const name of touchedNames) {
      if (heldBackNames.has(name)) {
        continue
      }
      if (localNames[name] === undefined) {
        delete nextNames[name]
      } else {
        nextNames[name] = localNames[name]
      }
    }

    const { value } = mergeUfoLib(
      { ...before, 'public.glyphOrder': knownOrder },
      {
        ...local,
        'public.glyphOrder': localOrder,
        'public.postscriptNames': nextNames,
      },
      before
    )
    await setDerived(libPath, before, value, ufo)
  }

  return {
    oids,
    writtenPaths: [...oids].flatMap(([path, oid]) =>
      oid === null ? [] : [path]
    ),
    excludedPaths,
  }
}
