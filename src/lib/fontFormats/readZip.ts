import { inflateSync } from 'fflate'

export interface ZipEntry {
  path: string
  isEncrypted: boolean
  read: () => Uint8Array
}

const END = 0x06054b50
const END_SIZE = 22
const END_64 = 0x06064b50
const LOCATOR_64 = 0x07064b50
const LOCATOR_64_SIZE = 20
const ENTRY = 0x02014b50
const ENTRY_SIZE = 46
const FILE_HEADER_SIZE = 30
const IN_EXTRA = 0xffffffff
const EXTRA_64 = 1

const DEFLATED = 8

const decodeAs = (encoding: string, bytes: Uint8Array) => {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

// macOS writes UTF-8 without saying so, and older Windows tools Big5.
const decodeName = (bytes: Uint8Array) =>
  decodeAs('utf-8', bytes) ??
  decodeAs('big5', bytes) ??
  new TextDecoder('latin1').decode(bytes)

const findEnd = (view: DataView) => {
  let padded: number | null = null
  for (let at = view.byteLength - END_SIZE; at >= 0; at -= 1) {
    if (view.getUint32(at, true) !== END) continue
    const end = at + END_SIZE + view.getUint16(at + 20, true)
    if (end === view.byteLength) return at
    // Tools that write to a pipe add bytes after it.
    padded ??= at
  }
  if (padded === null) throw new Error('No end of central directory')
  return padded
}

const findDirectory = (view: DataView) => {
  const end = findEnd(view)
  const start = view.getUint32(end + 16, true)
  const locator = end - LOCATOR_64_SIZE
  if (locator < 0 || view.getUint32(locator, true) !== LOCATOR_64) {
    return { start, end: start + view.getUint32(end + 12, true) }
  }
  const end64 = Number(view.getBigUint64(locator + 8, true))
  if (view.getUint32(end64, true) !== END_64) throw new Error('Broken zip64')
  const start64 = Number(view.getBigUint64(end64 + 48, true))
  return {
    start: start64,
    end: start64 + Number(view.getBigUint64(end64 + 40, true)),
  }
}

// Sizes that do not fit, or that a tool did not know in time, come last.
const readSizes = (
  view: DataView,
  sizes: number[],
  from: number,
  to: number
) => {
  let at = from
  while (at + 4 <= to && view.getUint16(at, true) !== EXTRA_64) {
    at += 4 + view.getUint16(at + 2, true)
  }
  at += 4
  return sizes.map((size) => {
    if (size !== IN_EXTRA) return size
    if (at + 8 > to) throw new Error('No zip64 size')
    at += 8
    return Number(view.getBigUint64(at - 8, true))
  })
}

// The number of files that a ZIP states is wrong in large ones from macOS, so
// the directory is read to its end.
export const readZip = (bytes: Uint8Array): ZipEntry[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const directory = findDirectory(view)
  const entries: ZipEntry[] = []
  let at = directory.start
  while (at < directory.end) {
    if (view.getUint32(at, true) !== ENTRY) throw new Error('Broken directory')
    const isEncrypted = Boolean(view.getUint16(at + 8, true) & 1)
    const method = view.getUint16(at + 10, true)
    const nameLength = view.getUint16(at + 28, true)
    const nameStart = at + ENTRY_SIZE
    const extraStart = nameStart + nameLength
    const extraEnd = extraStart + view.getUint16(at + 30, true)
    const [size, packedSize, header] = readSizes(
      view,
      [24, 20, 42].map((offset) => view.getUint32(at + offset, true)),
      extraStart,
      extraEnd
    )
    const path = decodeName(bytes.subarray(nameStart, extraStart))
      .replaceAll('\\', '/')
      .replace(/^(\.?\/)+/, '')
    at = extraEnd + view.getUint16(at + 32, true)
    if (path.endsWith('/')) continue
    entries.push({
      path,
      isEncrypted,
      read: () => {
        const start =
          header +
          FILE_HEADER_SIZE +
          view.getUint16(header + 26, true) +
          view.getUint16(header + 28, true)
        const packed = bytes.subarray(start, start + packedSize)
        const data =
          method === DEFLATED
            ? inflateSync(packed, { out: new Uint8Array(size) })
            : packed.slice()
        if (![0, DEFLATED].includes(method) || data.length !== size) {
          throw new Error(`Cannot unpack ${path}`)
        }
        return data
      },
    })
  }
  return entries
}
