import { patchText } from '@/lib/fontFormats/patchText'
import { parseGlifText } from '@/lib/fontFormats/ufoGlif'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { canonicalJson } from '@/lib/git/derivedPlistMerge'

export interface KeptText {
  text: string
  // 'rewritten': the change did not fit, so this is our own way of writing it.
  how: 'untouched' | 'exact' | 'patched' | 'rewritten'
}

interface Texts {
  // The file as it was read.
  source: string
  // How we write what was read from it, and how we write it now.
  asRead: string
  now: string
}

type Read = (text: string) => object

// Every field as it is now, or as the file had it where nobody changed it.
const isRight = (patched: string, texts: Texts, read: Read) => {
  try {
    const [result, source, asRead, now] = [
      patched,
      texts.source,
      texts.asRead,
      texts.now,
    ].map(
      (text) =>
        new Map(
          Object.entries(read(text)).map(([field, value]) => [
            field,
            canonicalJson(value ?? null),
          ])
        )
    )
    return [...new Set([...result!.keys(), ...now!.keys()])].every((field) => {
      const value = result!.get(field)
      return (
        value === now!.get(field) ||
        (asRead!.get(field) === now!.get(field) && value === source!.get(field))
      )
    })
  } catch {
    return false
  }
}

// Changes only what an edit changed. Order, spacing, comments and entries that
// we do not know stay as another program wrote them.
export const keepSourceText = (texts: Texts, read: Read): KeptText => {
  const { source, asRead, now } = texts
  if (asRead === now) return { text: source, how: 'untouched' }
  if (asRead === source) return { text: now, how: 'exact' }
  const patched = patchText(source, asRead, now)
  return patched !== null && isRight(patched, texts, read)
    ? { text: patched, how: 'patched' }
    : { text: now, how: 'rewritten' }
}

const NOT_TRANSFORMED = {
  xScale: 1,
  xyScale: 0,
  yxScale: 0,
  yScale: 1,
  xOffset: 0,
  yOffset: 0,
}

const readGlif = (text: string) => {
  const { components, ...glyph } = parseGlifText(text, '')
  return {
    ...glyph,
    glifStyle: null,
    sourceHash: null,
    components: components.map((component) => ({
      ...NOT_TRANSFORMED,
      ...component,
      identifier: component.identifier ?? null,
    })),
  }
}

export const keepGlifText = (texts: Texts) => keepSourceText(texts, readGlif)

export const keepPlistText = (texts: Texts) =>
  keepSourceText(texts, parseXmlPlist)
