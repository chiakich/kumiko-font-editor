import {
  extractGlyphsMetadata,
  extractGlyphsDocumentFields,
  extractGlyphsFontMasterFields,
  getGlyphsFormatVersion,
  type GlyphsDocument,
} from '@/lib/fontFormats/glyphsDocument'
import { buildFontDataFromGlyphsDocument } from '@/lib/fontFormats/glyphsImport'
import { keepWordsOfFile } from '@/lib/fontFormats/glyphsKeepWords'
import { isSameValue, keepValue } from '@/lib/fontFormats/glyphsKept'
import { readGlyphsPackageFromFiles } from '@/lib/fontFormats/glyphsPackage'
import type { GlyphsPackageData } from '@/lib/fontFormats/glyphsPackageFiles'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import type { ProjectSourceFormat } from '@/lib/project/projectFormats'
import type { KumikoProjectSourceData } from '@/lib/project/kumikoProjectTypes'
import type { FontData } from '@/domain'

export interface ImportedGlyphsProject {
  projectId: string
  title: string
  fontData: FontData
  projectMetadata: Record<string, unknown>
  projectSourceData: KumikoProjectSourceData
  projectSourceFormat: ProjectSourceFormat
  projectGlyphsPackage: GlyphsPackageData | null
}

const stripExtension = (fileName: string) =>
  fileName.replace(/\.(glyphs|glyphspackage)$/i, '')

const familyTitle = (document: GlyphsDocument, fallback: string) =>
  typeof document.familyName === 'string' && document.familyName.length > 0
    ? document.familyName
    : fallback

const glyphsSourceData = (input: {
  document: GlyphsDocument
  packageName: string | null
  repoPath: string | null
}): KumikoProjectSourceData => ({
  glyphs: {
    formatVersion: getGlyphsFormatVersion(input.document),
    packageName: input.packageName,
    repoPath: input.repoPath,
    isFullyRead: true,
    documentFields: extractGlyphsDocumentFields(input.document),
    fontMasterFields: extractGlyphsFontMasterFields(input.document),
  },
})

const readProject = (
  document: GlyphsDocument,
  packageName: string | null = null
) => {
  const fontData = buildFontDataFromGlyphsDocument(document)
  const projectMetadata = extractGlyphsMetadata(document) ?? {}
  const projectSourceData = glyphsSourceData({
    document,
    packageName,
    repoPath: null,
  })
  const glyphs = projectSourceData.glyphs!
  const formatVersion = getGlyphsFormatVersion(document)
  glyphs.marks = keepWordsOfFile(fontData, document, projectMetadata, {
    formatVersion,
    source: {
      formatVersion,
      fields: glyphs.documentFields ?? {},
      isFullyRead: true,
    },
  })
  return { fontData, projectMetadata, projectSourceData }
}

// Single-file .glyphs: parse the OpenStep document, then keep only Kumiko's
// canonical FontData plus compact non-vector metadata.
export const importGlyphsFile = async (
  file: File
): Promise<ImportedGlyphsProject> => {
  const text = await file.text()
  const document = parseOpenStep(text) as GlyphsDocument
  if (!document || typeof document !== 'object') {
    throw new Error('無法解析 .glyphs 檔案')
  }

  return {
    projectId: `glyphs-${Date.now()}`,
    title: familyTitle(document, stripExtension(file.name)),
    ...readProject(document),
    projectSourceFormat: 'glyphs',
    projectGlyphsPackage: null,
  }
}

// .glyphspackage folder: readGlyphsPackageFromFiles already assembles the
// document (fontinfo.plist + per-glyph .glyph files in order). Persist only the
// internal FontData, extracted metadata, and package naming hint.
export const importGlyphsPackage = async (
  files: FileList | File[]
): Promise<ImportedGlyphsProject> => {
  const { document, packageData, order } =
    await readGlyphsPackageFromFiles(files)
  const project = readProject(document, packageData.packageName)
  const { glyphOrder } = project.fontData

  return {
    projectId: `glyphs-${Date.now()}`,
    title: familyTitle(document, stripExtension(packageData.packageName)),
    ...project,
    projectSourceFormat: 'glyphspackage',
    projectGlyphsPackage: isSameValue(order, glyphOrder)
      ? packageData
      : { ...packageData, order: keepValue(order, glyphOrder) },
  }
}
