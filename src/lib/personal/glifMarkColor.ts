const MARK_KEY = 'public.markColor'

interface LibEntry {
  key: string
  // With the line break and the indent before it.
  start: number
  end: number
}

interface GlifLib {
  start: number
  end: number
  entries: LibEntry[]
  // Where the last entry ends. -1 for <dict/>, which has no room for one.
  tail: number
}

const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z]+)(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/g

const beforeSpace = (text: string, index: number) => {
  let at = index
  while (at > 0 && /\s/.test(text[at - 1]!)) at -= 1
  return at
}

// The entries of the lib itself, not those of a dict inside it.
const readLib = (text: string): GlifLib | null => {
  let depth = 0
  let start = -1
  let tail = -1
  let key: { start: number; text: number } | null = null
  let open: LibEntry | null = null
  const entries: LibEntry[] = []
  for (const token of text.matchAll(TOKEN)) {
    const [tag, slash, name, empty] = token
    const at = token.index
    const end = at + tag.length
    if (!name) continue
    if (start < 0) {
      if (name === 'lib' && !slash && !empty) start = at
      continue
    }
    if (name === 'lib' && slash) {
      return { start: beforeSpace(text, start), end, entries, tail }
    }
    if (slash) depth -= 1
    if (name === 'dict' && depth === 0) {
      if (!slash && !empty) tail = end
    } else if (depth === 1 && name === 'key') {
      if (!slash) key = { start: beforeSpace(text, at), text: end }
      else if (key) {
        open = { key: text.slice(key.text, at), start: key.start, end: -1 }
      }
    } else if (depth === 1 && open && (slash || empty)) {
      open.end = end
      tail = end
      entries.push(open)
      open = null
    }
    if (!slash && !empty) depth += 1
  }
  return null
}

const markOf = (lib: GlifLib | null) =>
  lib?.entries.find(({ key }) => key === MARK_KEY)

const withoutMark = (text: string) => {
  const lib = readLib(text)
  const mark = markOf(lib)
  if (!lib || !mark) return text
  const [from, to] =
    lib.entries.length > 1 ? [mark.start, mark.end] : [lib.start, lib.end]
  return text.slice(0, from) + text.slice(to)
}

// The colour goes where the other file has it.
const withMarkOf = (text: string, other: string) => {
  let bare = withoutMark(text)
  const source = readLib(other)
  const mark = markOf(source)
  if (!source || !mark) return bare
  const written = other.slice(mark.start, mark.end)
  let lib = readLib(bare)
  if (lib && lib.tail < 0) {
    bare = bare.slice(0, lib.start) + bare.slice(lib.end)
    lib = null
  }
  if (!lib) {
    const end = bare.lastIndexOf('</glyph>')
    if (end < 0) return bare
    const first = source.entries[0]!.start
    const last = source.entries.at(-1)!.end
    const added =
      other.slice(source.start, first) + written + other.slice(last, source.end)
    const at = beforeSpace(bare, end)
    return bare.slice(0, at) + added + bare.slice(at)
  }
  const index = source.entries.indexOf(mark)
  const previous = source.entries[index - 1]?.key
  const at =
    index === 0
      ? (lib.entries[0]?.start ?? lib.tail)
      : (lib.entries.find(({ key }) => key === previous)?.end ?? lib.tail)
  return bare.slice(0, at) + written + bare.slice(at)
}

// A colour in the font is the team's: neither mine nor its removal is sent.
export const keepMarkColorOf = (ours: string, inBranch: string | null) =>
  inBranch === null
    ? withoutMark(ours)
    : withoutMark(ours) === withoutMark(inBranch)
      ? inBranch
      : withMarkOf(ours, inBranch)
