import {
  extractGlyphsMetadata,
  getGlyphsFileVersion,
  type GlyphsDocument,
} from '@/lib/fontFormats/glyphsDocument'
import {
  createBaseGlyphsDocument,
  createGlyphsDocumentFromFontData,
  createGlyphsRecordFromFontDataGlyph,
  makeGlyphsRecordContext,
} from '@/lib/fontFormats/glyphsExport'
import {
  listOwnFileNames,
  makeGlyphFileNamer,
  toDiskName,
} from '@/lib/fontFormats/glyphsFileNames'
import {
  readFontFiles,
  writeFontFiles,
  writeOrderFile,
  type GlyphsPackageData,
} from '@/lib/fontFormats/glyphsPackageFiles'
import { serializeOpenStepValue } from '@/lib/fontFormats/openstepWriter'
import type { GlyphsSourceDocument } from '@/lib/fontFormats/glyphsMasters'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import type { FontData, GlyphData } from '@/domain'

export type { GlyphsPackageData }

export interface GeneratedGlyphsPackageData {
  packageName: string
  files: Record<string, string>
}

export interface GlyphsPackageBatchResult extends GeneratedGlyphsPackageData {
  totalGlyphs: number
}

interface ParsedGlyphFileEntry {
  glyph: Record<string, unknown>
  relativePath: string
}

export interface ParsedGlyphsPackage {
  document: GlyphsDocument
  packageData: GlyphsPackageData
  order: string[]
  projectMetadata: Record<string, unknown>
}

const normalizeSeparators = (value: string) => value.replace(/\\/g, '/')

const findPackageRoot = (relativePath: string) => {
  const normalized = normalizeSeparators(relativePath).replace(/^\/+/, '')
  const segments = normalized.split('/').filter(Boolean)

  for (let index = 0; index < segments.length; index += 1) {
    if (segments[index]?.endsWith('.glyphspackage')) {
      return {
        packageName: segments[index] ?? 'Untitled.glyphspackage',
        innerPath: segments.slice(index + 1).join('/'),
      }
    }
  }

  return null
}

const sortGlyphEntries = (
  entries: ParsedGlyphFileEntry[],
  orderedGlyphNames: string[]
) => {
  const orderIndex = new Map(
    orderedGlyphNames.map((glyphName, index) => [glyphName, index])
  )

  return [...entries].sort((left, right) => {
    const leftName =
      typeof left.glyph.glyphname === 'string' ? left.glyph.glyphname : ''
    const rightName =
      typeof right.glyph.glyphname === 'string' ? right.glyph.glyphname : ''
    const leftOrder = orderIndex.get(leftName)
    const rightOrder = orderIndex.get(rightName)

    if (leftOrder !== undefined && rightOrder !== undefined) {
      return leftOrder - rightOrder
    }
    if (leftOrder !== undefined) {
      return -1
    }
    if (rightOrder !== undefined) {
      return 1
    }
    return left.relativePath.localeCompare(right.relativePath)
  })
}

export const readGlyphsPackageFromFiles = async (
  inputFiles: FileList | File[]
): Promise<ParsedGlyphsPackage> => {
  const files = Array.from(inputFiles)
  if (files.length === 0) {
    throw new Error('未選取任何 .glyphspackage 檔案')
  }

  const fileEntries = await Promise.all(
    files.map(async (file) => {
      const text = await file.text()
      const packageRoot = findPackageRoot(file.webkitRelativePath || file.name)
      return {
        packageRoot,
        text,
      }
    })
  )

  const packageNames = [
    ...new Set(
      fileEntries.map((entry) => entry.packageRoot?.packageName).filter(Boolean)
    ),
  ]
  if (packageNames.length === 0) {
    throw new Error('選到的資料夾裡沒有找到 .glyphspackage')
  }
  if (packageNames.length > 1) {
    throw new Error('選到的資料夾裡有多個 .glyphspackage，請一次只選一個專案')
  }

  const packageName = packageNames[0] ?? 'Untitled.glyphspackage'

  const fileMap = Object.fromEntries(
    fileEntries
      .filter(
        (entry) =>
          entry.packageRoot?.packageName === packageName &&
          entry.packageRoot.innerPath
      )
      .map((entry) => [entry.packageRoot!.innerPath, entry.text] as const)
  )
  if (!fileMap['fontinfo.plist']) {
    throw new Error('找不到 fontinfo.plist，這不是有效的 .glyphspackage')
  }

  const {
    document: baseDocument,
    order: orderedGlyphNames,
    packageData,
  } = readFontFiles(fileMap, packageName)

  const glyphEntries = Object.entries(fileMap)
    .filter(
      ([relativePath]) =>
        relativePath.startsWith('glyphs/') && relativePath.endsWith('.glyph')
    )
    .map(([relativePath, text]) => ({
      glyph: parseOpenStep(text) as Record<string, unknown>,
      relativePath,
    }))

  const sortedGlyphEntries = sortGlyphEntries(glyphEntries, orderedGlyphNames)
  const glyphFiles = listOwnFileNames(
    new Map(
      sortedGlyphEntries.map(({ glyph, relativePath }) => [
        String(glyph.glyphname),
        relativePath.slice('glyphs/'.length),
      ])
    )
  )
  const document = {
    ...baseDocument,
    glyphs: sortedGlyphEntries.map((entry) => entry.glyph),
  } as GlyphsDocument

  return {
    document,
    packageData: { ...packageData, ...(glyphFiles && { glyphFiles }) },
    order: orderedGlyphNames,
    projectMetadata: extractGlyphsMetadata(document) ?? {},
  }
}

const ensureGlyphsPackageName = (value: string | null | undefined) => {
  const packageName = value?.trim() || 'Untitled.glyphspackage'
  return packageName.toLowerCase().endsWith('.glyphspackage')
    ? packageName
    : `${packageName}.glyphspackage`
}

export const createGlyphsPackageDataFromFontData = (input: {
  fontData: FontData
  projectMetadata: Record<string, unknown> | null
  packageName?: string | null
}): GeneratedGlyphsPackageData => {
  const document = createGlyphsDocumentFromFontData(
    input.fontData,
    input.projectMetadata,
    3
  )
  const files = writeFontFiles(document)
  const nameFile = makeGlyphFileNamer()
  const orderedGlyphNames: string[] = []

  for (const glyph of document.glyphs ?? []) {
    const glyphName =
      typeof glyph.glyphname === 'string' && glyph.glyphname.length > 0
        ? glyph.glyphname
        : 'untitled'
    const fileName = nameFile(glyphName)
    files[`glyphs/${fileName}`] = `${serializeOpenStepValue(glyph)}\n`
    orderedGlyphNames.push(glyphName)
  }

  Object.assign(files, writeOrderFile(orderedGlyphNames, 3))

  return {
    packageName: ensureGlyphsPackageName(input.packageName),
    files,
  }
}

// Files that Kumiko does not read, unless one of its own takes their place.
const listLeftovers = (
  otherFiles: Record<string, string> = {},
  files: Record<string, string>
) => {
  const taken = new Set(Object.keys(files).map(toDiskName))
  return Object.fromEntries(
    Object.entries(otherFiles).filter(([path]) => !taken.has(toDiskName(path)))
  )
}

export const createGlyphsPackageDataFromGlyphBatches = async (input: {
  baseFontData: FontData
  projectMetadata: Record<string, unknown> | null
  glyphBatches: AsyncIterable<GlyphData[]>
  packageData?: GlyphsPackageData | null
  source?: GlyphsSourceDocument
}): Promise<GlyphsPackageBatchResult> => {
  const options = { formatVersion: 3, source: input.source } as const
  const document = createBaseGlyphsDocument(
    input.baseFontData,
    input.projectMetadata,
    options
  )
  const version = getGlyphsFileVersion(document)
  const context = makeGlyphsRecordContext(
    input.baseFontData,
    input.projectMetadata,
    options
  )

  const files = writeFontFiles(document)
  const nameFile = makeGlyphFileNamer(input.packageData?.glyphFiles)
  const orderedGlyphNames: string[] = []
  let totalGlyphs = 0

  for await (const glyphBatch of input.glyphBatches) {
    for (const glyph of glyphBatch) {
      const glyphRecord = createGlyphsRecordFromFontDataGlyph(
        undefined,
        glyph,
        3,
        context
      )
      const glyphName =
        typeof glyphRecord.glyphname === 'string' &&
        glyphRecord.glyphname.length > 0
          ? glyphRecord.glyphname
          : 'untitled'
      const fileName = nameFile(glyphName)
      files[`glyphs/${fileName}`] =
        `${serializeOpenStepValue(glyphRecord, version)}\n`
      orderedGlyphNames.push(glyphName)
      totalGlyphs += 1
    }
  }

  Object.assign(
    files,
    writeOrderFile(orderedGlyphNames, version, input.packageData?.order)
  )

  return {
    packageName: ensureGlyphsPackageName(input.packageData?.packageName),
    files: { ...listLeftovers(input.packageData?.otherFiles, files), ...files },
    totalGlyphs,
  }
}

export const writeGlyphsPackageToDirectory = async (
  packageData: GeneratedGlyphsPackageData
) => {
  const picker = (
    window as Window & {
      showDirectoryPicker?: (options?: {
        mode?: 'read' | 'readwrite'
      }) => Promise<FileSystemDirectoryHandle>
    }
  ).showDirectoryPicker

  if (!picker) {
    throw new Error('目前瀏覽器不支援資料夾輸出，請使用 Chrome 或 Edge')
  }

  const rootHandle = await picker({ mode: 'readwrite' })
  const packageHandle = await rootHandle.getDirectoryHandle(
    packageData.packageName,
    { create: true }
  )

  for (const relativePath of Object.keys(packageData.files)) {
    const text = packageData.files[relativePath]
    if (typeof text !== 'string') {
      continue
    }

    const parts = normalizeSeparators(relativePath).split('/').filter(Boolean)
    if (parts.length === 0) {
      continue
    }

    let directoryHandle = packageHandle
    for (const part of parts.slice(0, -1)) {
      directoryHandle = await directoryHandle.getDirectoryHandle(part, {
        create: true,
      })
    }

    const fileName = parts[parts.length - 1]
    if (!fileName) {
      continue
    }

    const fileHandle = await directoryHandle.getFileHandle(fileName, {
      create: true,
    })
    const writable = await fileHandle.createWritable()
    await writable.write(text)
    await writable.close()
  }
}
