// Writes property lists the way Glyphs lays them out, so that a file that was
// not edited stays the same to the letter.

// Values that Glyphs writes on one line.
const ONE_LINE_KEYS = new Set([
  'center',
  'color',
  'end',
  'fillColor',
  'ip',
  'origin',
  'other1',
  'other2',
  'place',
  'pos',
  'rc',
  'scale',
  'size',
  'slant',
  'start',
  'strokeColor',
  'target',
  'transform',
  'unicode',
])
const ONE_LINE_ITEM_KEYS = new Set(['colors', 'nodes'])

const NUMBER_LIKE = /^(?:(?:\d+\.?\d*|\.\d+)(?:e\d+)?|nan|inf|infinity)$/i

// A text that could be a number is always between quotes.
const isPlain = (value: string) =>
  /^[A-Za-z0-9._$]+$/.test(value) && !NUMBER_LIKE.test(value)

const quoteString = (value: string, version: number) => {
  if (isPlain(value)) return value
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `"${version < 3 ? escaped.replace(/\n/g, '\\012') : escaped}"`
}

// Data between angle brackets, which the parser wraps to tell it from text.
export interface OpenStepData {
  $data: string
}

const isData = (value: object): value is OpenStepData =>
  '$data' in value && Object.keys(value).length === 1

export const writeOpenStepKey = (
  key: string,
  chunks: string[],
  version: number
) => {
  chunks.push(quoteString(key, version), ' = ')
}

const isCodePoint = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9A-F]+$/i.test(value)

const isLeftOut = (value: unknown) => value === undefined || value === null

export const writeOpenStepValue = (
  value: unknown,
  chunks: string[],
  version = 3,
  isOneLine = false,
  key = ''
) => {
  if (Array.isArray(value)) {
    if (isOneLine) {
      chunks.push('(')
      value.forEach((item, index) => {
        if (index > 0) chunks.push(',')
        writeOpenStepValue(item, chunks, version, Array.isArray(item))
      })
      chunks.push(')')
      return
    }
    const areItemsOneLine = ONE_LINE_ITEM_KEYS.has(key)
    chunks.push('(\n')
    value.forEach((item, index) => {
      writeOpenStepValue(item, chunks, version, areItemsOneLine)
      chunks.push(index < value.length - 1 || version >= 4 ? ',\n' : '\n')
    })
    chunks.push(')')
    return
  }
  if (value && typeof value === 'object') {
    if (isData(value)) {
      chunks.push('<', value.$data, '>')
      return
    }
    const record = value as Record<string, unknown>
    chunks.push('{\n')
    const names = Object.keys(record)
    // Only the axes of a smart glyph stay in their own order.
    if (key !== 'partSelection') names.sort()
    for (const name of names) {
      if (isLeftOut(record[name])) continue
      writeOpenStepKey(name, chunks, version)
      const child = record[name]
      // The one text that may look like a number: a code point of Glyphs 2.
      if (name === 'unicode' && version < 3 && isCodePoint(child)) {
        chunks.push(child)
      } else {
        const isShort = ONE_LINE_KEYS.has(name)
        writeOpenStepValue(child, chunks, version, isShort, name)
      }
      chunks.push(';\n')
    }
    chunks.push('}')
    return
  }
  if (typeof value === 'string') chunks.push(quoteString(value, version))
  else if (typeof value === 'number') chunks.push(String(value))
  else if (typeof value === 'boolean') chunks.push(value ? '1' : '0')
  else chunks.push('""')
}

export const serializeOpenStepValue = (value: unknown, version = 3) => {
  const chunks: string[] = []
  writeOpenStepValue(value, chunks, version)
  return chunks.join('')
}
