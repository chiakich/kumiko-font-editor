import { unzip, type Unzipped } from 'fflate'

const SOURCE_FOLDER = /\.(ufo|glyphspackage)\//i
const SINGLE_SOURCE = /\.(ttf|otf|woff2?|glyphs|zip)$/i
const HIDDEN = /(^|\/)(\.|__MACOSX\/)/

const isZip = (file: File) => /\.zip$/i.test(file.name)

const readZip = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return new Promise<Unzipped>((resolve, reject) =>
    unzip(
      bytes,
      { filter: ({ name }) => !name.endsWith('/') && !HIDDEN.test(name) },
      (error, files) =>
        error
          ? reject(new Error('無法讀取這個 ZIP 檔。', { cause: error }))
          : resolve(files)
    )
  )
}

const getFileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

const makeFile = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name)

const makeFolderFile = (path: string, bytes: Uint8Array) =>
  Object.defineProperty(
    makeFile(bytes, getFileName(path)),
    'webkitRelativePath',
    {
      value: path,
    }
  )

const listFiles = async (zip: File): Promise<File[]> => {
  const files = Object.entries(await readZip(zip)).map(
    ([name, bytes]) => [name.replaceAll('\\', '/'), bytes] as const
  )
  const paths = files.map(([path]) => path)
  const folder = zip.name.replace(/\.zip$/i, '')
  if (paths.includes('metainfo.plist')) {
    const name = /\.ufo$/i.test(folder) ? folder : `${folder}.ufo`
    return files.map(([path, bytes]) =>
      makeFolderFile(`${name}/${path}`, bytes)
    )
  }
  if (
    paths.some(
      (path) => SOURCE_FOLDER.test(path) || /\.designspace$/i.test(path)
    )
  ) {
    const root = paths[0].split('/', 1)[0]
    const hasOneRoot = paths.every((path) => path.startsWith(`${root}/`))
    return files.map(([path, bytes]) =>
      makeFolderFile(hasOneRoot ? path : `${folder}/${path}`, bytes)
    )
  }

  const sources = files.filter(([path]) => SINGLE_SOURCE.test(path))
  if (sources.length === 0) {
    throw new Error('這個 ZIP 檔裡沒有可以匯入的字型。')
  }
  if (sources.length > 1) {
    const names = sources.map(([path]) => getFileName(path))
    throw new Error(
      `這個 ZIP 檔裡有 ${names.length} 個字型（${names.slice(0, 3).join('、')}${names.length > 3 ? '…' : ''}）。請解壓縮後選一個匯入。`
    )
  }
  const [[path, bytes]] = sources
  return unpackZip([makeFile(bytes, getFileName(path))])
}

// A ZIP takes the place of the folder or the file in it.
export const unpackZip = async (files: File[]): Promise<File[]> =>
  files.length === 1 && isZip(files[0]) ? listFiles(files[0]) : files
