import opentype from 'opentype.js'

const isMacRoman = (platform: number, encoding: number) =>
  platform === 1 && encoding === 0

const isUnicode = (platform: number, encoding: number) =>
  platform === 0
    ? encoding !== 5
    : platform === 3 && [0, 1, 10].includes(encoding)

const WOFF = 0x774f4646

const findCmap = (view: DataView) => {
  if (view.getUint32(0) === WOFF) return null
  const isCmap = (record: number) => view.getUint32(record) === 0x636d6170
  const records = Array.from(
    { length: view.getUint16(4) },
    (_, index) => 12 + index * 16
  )
  const record = records.find(isCmap)
  return record === undefined ? null : view.getUint32(record + 8)
}

// opentype.js takes the last subtable that it knows. That can be the one for
// Mac Roman, which has no Chinese and which it cannot read before others.
const hideMacRoman = (buffer: ArrayBuffer) => {
  const view = new DataView(buffer)
  const cmap = findCmap(view)
  if (cmap === null) return buffer
  const subtables = Array.from(
    { length: view.getUint16(cmap + 2) },
    (_, index) => {
      const at = cmap + 4 + index * 8
      return { at, ids: [view.getUint16(at), view.getUint16(at + 2)] as const }
    }
  )
  const known = subtables.filter(
    ({ ids }) => isMacRoman(...ids) || isUnicode(...ids)
  )
  if (
    !known.some(({ ids }) => isUnicode(...ids)) ||
    !isMacRoman(...known.at(-1)!.ids)
  ) {
    return buffer
  }
  const copy = buffer.slice(0)
  for (const { at, ids } of known) {
    if (isMacRoman(...ids)) new DataView(copy).setUint16(at + 2, 0xffff)
  }
  return copy
}

export const parseOpenType = (buffer: ArrayBuffer) => {
  let readable = buffer
  try {
    readable = hideMacRoman(buffer)
  } catch {
    // opentype.js says what is wrong with a file that is cut off.
  }
  return opentype.parse(readable)
}
