import type { FontInfo } from '@/domain'
import { findCustomParameter } from '@/lib/fontFormats/glyphsAxes'

type Raw = Record<string, unknown>
type Value = number | number[]
type Written = number | (number | string)[]

const toNumber = (value: unknown) => {
  const number =
    typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number)
    ? number
    : undefined
}

const toNumbers = (value: unknown, read = toNumber) => {
  if (!Array.isArray(value)) return undefined
  const numbers = value.map((item) => read(item))
  return numbers.every((item) => item !== undefined) ? numbers : undefined
}

const MASTER_NUMBERS: Record<string, string> = {
  typoAscender: 'openTypeOS2TypoAscender',
  typoDescender: 'openTypeOS2TypoDescender',
  typoLineGap: 'openTypeOS2TypoLineGap',
  winAscent: 'openTypeOS2WinAscent',
  winDescent: 'openTypeOS2WinDescent',
  hheaAscender: 'openTypeHheaAscender',
  hheaDescender: 'openTypeHheaDescender',
  hheaLineGap: 'openTypeHheaLineGap',
  underlinePosition: 'postscriptUnderlinePosition',
  underlineThickness: 'postscriptUnderlineThickness',
}

const FONT_LISTS: Record<string, string> = {
  fsType: 'openTypeOS2Type',
  panose: 'openTypeOS2Panose',
  unicodeRanges: 'openTypeOS2UnicodeRanges',
}

const CODE_PAGES = 'codePageRanges'
const CODE_PAGE_KEY = 'openTypeOS2CodePageRanges'
// The bit of each code page.
const CODE_PAGE_BITS: Record<number, number> = {
  1252: 0,
  1250: 1,
  1251: 2,
  1253: 3,
  1254: 4,
  1255: 5,
  1256: 6,
  1257: 7,
  1258: 8,
  874: 16,
  932: 17,
  936: 18,
  949: 19,
  950: 20,
  1361: 21,
  869: 48,
  866: 49,
  865: 50,
  864: 51,
  863: 52,
  862: 53,
  861: 54,
  860: 55,
  857: 56,
  855: 57,
  852: 58,
  775: 59,
  737: 60,
  708: 61,
  850: 62,
  437: 63,
}

const toCodePageBit = (page: unknown) =>
  toNumber(
    typeof page === 'string' && page.startsWith('bit ')
      ? page.slice(4)
      : CODE_PAGE_BITS[Number(page)]
  )

const toCodePage = (bit: number) =>
  toNumber(
    Object.keys(CODE_PAGE_BITS).find(
      (page) => CODE_PAGE_BITS[Number(page)] === bit
    )
  ) ?? `bit ${bit}`

const SELECTION_KEY = 'openTypeOS2Selection'
const SELECTION_BITS: Record<string, number> = {
  'Use Typo Metrics': 7,
  'Has WWS Names': 8,
}

const readParameter = (owner: Raw, name: string) =>
  findCustomParameter(owner, name)?.value

const readFontValues = (font: Raw): Record<string, Value | undefined> => {
  const lists = Object.entries(FONT_LISTS).map(([name, key]) => [
    key,
    toNumbers(readParameter(font, name)),
  ])
  const selection = Object.entries(SELECTION_BITS).flatMap(([name, bit]) =>
    toNumber(readParameter(font, name)) ? [bit] : []
  )
  return {
    ...Object.fromEntries(lists),
    [CODE_PAGE_KEY]: toNumbers(readParameter(font, CODE_PAGES), toCodePageBit),
    [SELECTION_KEY]: selection.length > 0 ? selection : undefined,
  }
}

// Font files and UFO want whole numbers for all but the underline.
const readMasterValue = (font: Raw, master: Raw, name: string) => {
  const value = toNumber(
    readParameter(master, name) ?? readParameter(font, name)
  )
  if (value === undefined || name.startsWith('underline')) return value
  return Math.round(name.startsWith('win') ? Math.abs(value) : value)
}

export const readGlyphsParameters = (
  font: Raw,
  master: Raw = {}
): NonNullable<FontInfo['customData']> => {
  const numbers = Object.entries(MASTER_NUMBERS).map(([name, key]) => [
    key,
    readMasterValue(font, master, name),
  ])
  const values: Record<string, Value | undefined> = {
    ...Object.fromEntries(numbers),
    ...readFontValues(font),
  }
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, Value] => entry[1] !== undefined
    )
  )
}

const setParameter = (owner: Raw, name: string, value?: Written): Raw => {
  const before = Array.isArray(owner.customParameters)
    ? (owner.customParameters as Raw[])
    : []
  const at = before.findIndex((item) => item.name === name && !item.disabled)
  const entries = value === undefined ? [] : [{ name, value }]
  const customParameters =
    at < 0
      ? [...before, ...entries]
      : [...before.slice(0, at), ...entries, ...before.slice(at + 1)]
  return { ...owner, customParameters }
}

const isSame = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right)

// Values that the project does not have stay as they are in the file, as
// projects made by older versions do not know them.
export const writeGlyphsParameters = (
  font: Raw,
  masters: Raw[],
  fontInfo: FontInfo | undefined,
  // The master that the values of the project came from.
  readMaster: Raw = masters[0] ?? {}
): { customParameters: unknown; fontMaster: Raw[] } => {
  const wanted = fontInfo?.customData ?? {}
  const before = readFontValues(font)
  let edited = font
  const setIfChanged = (name: string, key: string, value?: Value) => {
    if (value && !isSame(value, before[key])) {
      edited = setParameter(edited, name, value)
    }
  }
  for (const [name, key] of Object.entries(FONT_LISTS)) {
    setIfChanged(name, key, toNumbers(wanted[key]))
  }
  const bits = toNumbers(wanted[CODE_PAGE_KEY])
  if (bits && !isSame(bits, before[CODE_PAGE_KEY])) {
    edited = setParameter(edited, CODE_PAGES, bits.map(toCodePage))
  }
  const selection = toNumbers(wanted[SELECTION_KEY])
  if (selection) {
    for (const [name, bit] of Object.entries(SELECTION_BITS)) {
      const isOn = selection.includes(bit)
      if (isOn !== Boolean(toNumber(readParameter(font, name)))) {
        edited = setParameter(edited, name, isOn ? 1 : undefined)
      }
    }
  }

  let fontMaster = masters
  for (const [name, key] of Object.entries(MASTER_NUMBERS)) {
    const value = toNumber(wanted[key])
    const shown = readMasterValue(font, readMaster, name)
    if (value === undefined || value === shown) continue
    const isOfFont =
      readParameter(font, name) !== undefined &&
      readParameter(readMaster, name) === undefined
    if (isOfFont) {
      edited = setParameter(edited, name, value)
      continue
    }
    // Masters that have a value of their own keep it.
    const sharing = fontMaster.filter(
      (master) => readMasterValue(font, master, name) === shown
    )
    const changed = new Set(
      sharing.length > 0 ? sharing : fontMaster.slice(0, 1)
    )
    fontMaster = fontMaster.map((master) =>
      changed.has(master) ? setParameter(master, name, value) : master
    )
  }
  return { customParameters: edited.customParameters, fontMaster }
}
