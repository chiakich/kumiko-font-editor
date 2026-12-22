import { readZip, type ZipEntry } from '@/lib/fontFormats/readZip'
import {
  isDesignspaceFile,
  isRelevantUfoTextFile,
} from '@/lib/fontFormats/ufoWorkspace'

const SINGLE_SOURCE = /\.(ttf|otf|woff2?|glyphs|zip)$/i
const PACKAGE_FILE = /\.glyphspackage\//i
// Glyph files can start with a dot, as in .notdef.glif.
const HIDDEN = /(^|\/)(__MACOSX\/|\._|\.DS_Store$|\.[^/]+\/)/

const isZip = (file: File) => /\.zip$/i.test(file.name)
const isSourceFile = (path: string) =>
  isRelevantUfoTextFile(path) ||
  isDesignspaceFile(path) ||
  PACKAGE_FILE.test(path)

const getFileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

const refuse = (cause: unknown) => new Error('無法讀取這個 ZIP 檔。', { cause })

const makeFile = ({ path, isEncrypted, read }: ZipEntry) => {
  if (isEncrypted) throw new Error('這個 ZIP 檔有密碼，請先解壓縮。')
  try {
    return new File([read() as Uint8Array<ArrayBuffer>], getFileName(path))
  } catch (error) {
    throw refuse(error)
  }
}

const makeFolderFile = (entry: ZipEntry) =>
  Object.defineProperty(makeFile(entry), 'webkitRelativePath', {
    value: entry.path,
  })

const addFolder = (folder: string, entries: ZipEntry[]) =>
  entries.map((entry) => ({ ...entry, path: `${folder}/${entry.path}` }))

// The folder that someone who unpacks the ZIP would choose.
const placeInFolder = (zipName: string, entries: ZipEntry[]) => {
  const name = zipName.replace(/(\.(ufo|glyphspackage))?\.zip$/i, '') || 'ZIP'
  const paths = entries.map(({ path }) => path)
  if (paths.includes('metainfo.plist')) return addFolder(`${name}.ufo`, entries)
  if (
    paths.includes('fontinfo.plist') &&
    paths.some((path) => /^glyphs\/[^/]+\.glyph$/i.test(path))
  ) {
    return addFolder(`${name}.glyphspackage`, entries)
  }
  const root = paths[0]?.split('/', 1)[0]
  return paths.every((path) => path.startsWith(`${root}/`))
    ? entries
    : addFolder(name, entries)
}

const pickSingleSource = (entries: ZipEntry[]) => {
  const sources = entries.filter(({ path }) => SINGLE_SOURCE.test(path))
  if (sources.length === 0) {
    throw new Error('這個 ZIP 檔裡沒有可以匯入的字型。')
  }
  if (sources.length > 1) {
    const names = sources.map(({ path }) => getFileName(path))
    throw new Error(
      `這個 ZIP 檔裡有 ${names.length} 個字型（${names.slice(0, 3).join('、')}${names.length > 3 ? '…' : ''}）。請解壓縮後選一個匯入。`
    )
  }
  return sources[0]
}

const listEntries = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    return readZip(bytes)
  } catch (error) {
    throw refuse(error)
  }
}

// A ZIP takes the place of the folder or the file in it.
export const unpackZip = async (files: File[]): Promise<File[]> => {
  if (files.length !== 1 || !isZip(files[0])) return files
  const entries = placeInFolder(
    files[0].name,
    (await listEntries(files[0])).filter(({ path }) => !HIDDEN.test(path))
  )
  const sourceFiles = entries.filter(({ path }) => isSourceFile(path))
  return sourceFiles.length > 0
    ? sourceFiles.map(makeFolderFile)
    : unpackZip([makeFile(pickSingleSource(entries))])
}
