import {
  createBaseGlyphsDocument,
  createGlyphsRecordFromFontDataGlyph,
  makeGlyphsRecordContext,
} from '@/lib/fontFormats/glyphsExport'
import { getGlyphsFileVersion } from '@/lib/fontFormats/glyphsDocument'
import { serializeOpenStepValue } from '@/lib/fontFormats/openstepWriter'
import { getGlyphsSourceDocument } from '@/lib/fontFormats/canonicalGlyphsExport'
import { makeGlyphFileNamer } from '@/lib/fontFormats/glyphsFileNames'
import {
  writeFontFiles,
  writeOrderFile,
  type GlyphsPackageData,
} from '@/lib/fontFormats/glyphsPackageFiles'
import {
  listKumikoGlyphMetadataForProject,
  listSyncDirtyKumikoGlyphIds,
  loadKumikoGlyphRecords,
  loadKumikoProjectRecord,
  loadKumikoUiValue,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'
import {
  GLYPHS_PACKAGE_UI_KEY,
  PROJECT_METADATA_UI_KEY,
} from '@/lib/project/projectRepository'
import {
  kumikoGlyphRecordToGlyphData,
  kumikoRecordsToFontData,
} from '@/lib/project/kumikoFontDataAdapter'
import type {
  MaterializedFile,
  MaterializeOptions,
} from '@/lib/fontFormats/formatAdapter/types'

const GLYPH_LOAD_BATCH_SIZE = 128

const joinPath = (...parts: Array<string | null | undefined>) =>
  parts
    .flatMap((part) => (part ?? '').split('/'))
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/')

const packageRootFor = (title: string, projectId: string) => {
  const name = (title || projectId).trim() || projectId
  return name.toLowerCase().endsWith('.glyphspackage')
    ? name
    : `${name}.glyphspackage`
}

// glyphName → file name, decided once so materialize and listPaths agree and a
// partial rebuild writes the same path a full one would.
const buildPackageFileNames = (
  glyphIds: readonly string[],
  packageData: GlyphsPackageData | null
) => {
  const nameFile = makeGlyphFileNamer(packageData?.glyphFiles)
  return new Map(glyphIds.map((glyphId) => [glyphId, nameFile(glyphId)]))
}

const loadPackageContext = async (projectId: string) => {
  const project = await loadKumikoProjectRecord(projectId)
  if (!project) {
    throw new Error('找不到 Kumiko 專案')
  }
  const metadata = await listKumikoGlyphMetadataForProject(projectId)
  const ordered = new Set(project.glyphOrder)
  const glyphIds = [
    ...project.glyphOrder.filter((glyphId) =>
      metadata.some((glyph) => glyph.glyphId === glyphId)
    ),
    ...metadata
      .map((glyph) => glyph.glyphId)
      .filter((glyphId) => !ordered.has(glyphId)),
  ]
  const packageData = await loadKumikoUiValue<GlyphsPackageData>(
    projectId,
    GLYPHS_PACKAGE_UI_KEY
  )
  return {
    project,
    packageData,
    glyphIds,
    root: packageRootFor(project.title, project.projectId),
    fileNames: buildPackageFileNames(glyphIds, packageData),
  }
}

const describeFont = async (
  project: NonNullable<Awaited<ReturnType<typeof loadKumikoProjectRecord>>>
) => {
  // Font-level fields only, the geometry of glyphs is not needed.
  const fontData = kumikoRecordsToFontData(project, [])
  const metadata = await loadKumikoUiValue<Record<string, unknown>>(
    project.projectId,
    PROJECT_METADATA_UI_KEY
  )
  const options = {
    formatVersion: 3,
    source: getGlyphsSourceDocument(project),
  } as const
  return {
    context: makeGlyphsRecordContext(fontData, metadata, options),
    version: Math.max(3, getGlyphsFileVersion(options.source?.fields)),
    makeFiles: () =>
      writeFontFiles(createBaseGlyphsDocument(fontData, metadata, options)),
  }
}

// The .glyphspackage projection: one .glyph file per glyph holding every
// master, plus fontinfo.plist and order.plist at the package root.
export async function* materializeGlyphsPackage(
  options: MaterializeOptions
): AsyncGenerator<MaterializedFile> {
  const { project, packageData, glyphIds, root, fileNames } =
    await loadPackageContext(options.projectId)
  const scope = options.scope ?? 'all'
  const dirtyGlyphIds =
    scope === 'dirty'
      ? new Set(await listSyncDirtyKumikoGlyphIds(options.projectId))
      : null
  const scopedGlyphIds = dirtyGlyphIds
    ? glyphIds.filter((glyphId) => dirtyGlyphIds.has(glyphId))
    : glyphIds

  options.onTotal?.(scopedGlyphIds.length)

  const { context, version, makeFiles } = await describeFont(project)
  const includeFontLevel = scope === 'all' || project.syncDirty === 1

  if (includeFontLevel) {
    for (const [name, text] of Object.entries(makeFiles())) {
      yield {
        path: joinPath(root, name),
        text,
        entity: { kind: 'font', part: 'info' },
        countsTowardTotal: false,
      }
    }
  }

  for (
    let start = 0;
    start < scopedGlyphIds.length;
    start += GLYPH_LOAD_BATCH_SIZE
  ) {
    const batchIds = scopedGlyphIds.slice(start, start + GLYPH_LOAD_BATCH_SIZE)
    const records = await loadKumikoGlyphRecords(
      batchIds.map((glyphId) => makeKumikoGlyphKey(options.projectId, glyphId))
    )
    for (const record of records) {
      const fileName = fileNames.get(record.glyphId)
      if (!fileName) {
        continue
      }
      const glyphRecord = createGlyphsRecordFromFontDataGlyph(
        undefined,
        kumikoGlyphRecordToGlyphData(record),
        3,
        context
      )
      yield {
        path: joinPath(root, 'glyphs', fileName),
        text: `${serializeOpenStepValue(glyphRecord, version)}\n`,
        entity: { kind: 'glyph', name: record.glyphId },
        countsTowardTotal: true,
      }
    }
  }

  // The order file always lists every live glyph: a partial rebuild must not
  // shrink it to whatever happened to be dirty.
  yield {
    path: joinPath(root, 'order.plist'),
    text: writeOrderFile(glyphIds, version, packageData?.order)['order.plist'],
    entity: { kind: 'font', part: 'order' },
    countsTowardTotal: false,
  }
}

export const listGlyphsPackagePaths = async (projectId: string) => {
  const { project, glyphIds, root, fileNames } =
    await loadPackageContext(projectId)
  const { makeFiles } = await describeFont(project)
  return [
    ...Object.keys(makeFiles()).map((name) => joinPath(root, name)),
    joinPath(root, 'order.plist'),
    ...glyphIds
      .map((glyphId) => fileNames.get(glyphId))
      .filter((fileName): fileName is string => Boolean(fileName))
      .map((fileName) => joinPath(root, 'glyphs', fileName)),
  ]
}
