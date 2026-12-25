import { alignLines } from '@/lib/fontFormats/alignLines'
import { decodeEntities } from '@/lib/fontFormats/xmlTree'

const TAG = /<(\/?)([A-Za-z]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)\s*(\/?)>/g
const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

// Written by some programs, left out by us.
const DEFAULTS: Record<string, string> = {
  type: 'offcurve',
  smooth: 'no',
  xScale: '1',
  yScale: '1',
  xyScale: '0',
  yxScale: '0',
  xOffset: '0',
  yOffset: '0',
}

const plainNumber = (value: string) =>
  /^[+-]?(\d+\.?\d*|\.\d+)$/.test(value) ? `${Number(value) + 0}` : value

// The same for two lines that say the same.
const toPlainLine = (line: string) =>
  line
    .replace(
      TAG,
      (_, slash: string, name: string, raw: string, end: string) => {
        const attributes = [...raw.matchAll(ATTRIBUTE)]
          .map(([, key, double, single]) => [
            key!,
            plainNumber(decodeEntities(double ?? single ?? '')),
          ])
          .filter(([key, value]) => DEFAULTS[key!] !== value)
          .map(([key, value]) => ` ${key}=${JSON.stringify(value)}`)
          .sort()
        return `<${slash}${name}${attributes.join('')}${end}>`
      }
    )
    .replace(/&(quot|apos|gt);/g, (entity) => decodeEntities(entity))
    .trim()

const indentOf = (line: string) => /^[\t ]*/.exec(line)![0]

interface Change {
  // Lines of the text before, and what stands there now.
  from: number
  to: number
  lines: string[]
}

const listChanges = (before: string[], after: string[]): Change[] => {
  const kept = alignLines(before, after)
  const changes: Change[] = []
  let from = 0
  let fromAfter = 0
  for (let index = 0; index <= before.length; index += 1) {
    const at = index === before.length ? after.length : kept[index]!
    if (at < 0) continue
    if (index > from || at > fromAfter) {
      changes.push({ from, to: index, lines: after.slice(fromAfter, at) })
    }
    from = index + 1
    fromAfter = at + 1
  }
  return changes
}

// Where in the file each line of ours is, also where the order is another.
const findLines = (ours: string[], file: string[]) => {
  const plain = file.map(toPlainLine)
  const plainOurs = ours.map(toPlainLine)
  const found = alignLines(plainOurs, plain)
  const taken = new Set(found)
  const places = new Map<string, number[]>()
  plain.forEach((line, index) => {
    if (!taken.has(index))
      places.set(line, [...(places.get(line) ?? []), index])
  })
  const missing = new Map<string, number>()
  plainOurs.forEach((line, index) => {
    if (found[index]! < 0) missing.set(line, (missing.get(line) ?? 0) + 1)
  })
  plainOurs.forEach((line, index) => {
    const at = places.get(line)
    if (found[index]! < 0 && missing.get(line) === 1 && at?.length === 1) {
      found[index] = at[0]!
    }
  })
  return found
}

// Makes the change from `before` to `after` in a text that says the same as
// `before` in its own way. null where a changed line is not in there.
export const patchText = (
  text: string,
  before: string,
  after: string
): string | null => {
  const file = text.split('\n')
  const lineEnd = file[0]!.endsWith('\r') ? '\r' : ''
  const ours = before.split('\n')
  const places = findLines(ours, file)
  const indents = new Map<string, string>()
  ours.forEach((line, index) => {
    const at = places[index]!
    if (at >= 0 && line && !indents.has(indentOf(line))) {
      indents.set(indentOf(line), indentOf(file[at]!))
    }
  })
  const asInFile = (line: string) => {
    const indent = indentOf(line)
    return `${indents.get(indent) ?? indent}${line.slice(indent.length)}${lineEnd}`
  }

  const changed: string[][] = file.map((line) => [line])
  const inserted = new Map<number, string[]>()
  for (const { from, to, lines } of listChanges(ours, after.split('\n'))) {
    const at = [...places.slice(from, to)]
    if (at.includes(-1)) return null
    const written = lines.map(asInFile)
    if (at.length > 0) {
      // Line by line, so that a comment in between keeps its place.
      at.forEach((place, index) => {
        changed[place] =
          index === at.length - 1
            ? written.slice(index)
            : written.slice(index, index + 1)
      })
      continue
    }
    const previous = from > 0 ? places[from - 1]! : -1
    const next = places[from] ?? -1
    const place = previous >= 0 ? previous + 1 : next
    if (place < 0) return null
    inserted.set(place, [...(inserted.get(place) ?? []), ...written])
  }
  const result: string[] = []
  for (let index = 0; index <= file.length; index += 1) {
    result.push(...(inserted.get(index) ?? []), ...(changed[index] ?? []))
  }
  return result.join('\n')
}
