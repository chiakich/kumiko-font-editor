export interface ProofItem {
  character: string
  // null for a character that the font does not have.
  glyphId: string | null
}

const GROUP = 5
const PLACE_IN_GROUP = 2

// The glyph comes back every few characters, never below itself.
export const buildUsualItems = (
  current: ProofItem,
  neighbours: ProofItem[],
  count: number
): ProofItem[] => {
  let next = 0
  return Array.from({ length: count }, (_, index) =>
    index % GROUP === PLACE_IN_GROUP || neighbours.length === 0
      ? current
      : neighbours[next++ % neighbours.length]!
  ).slice(0, neighbours.length === 0 ? 1 : count)
}

const listCharacters = (text: string) =>
  Array.from(
    // Without what is not seen, like the joiners in emoji.
    text
      .replace(/\s+/gu, ' ')
      .replace(/[\p{Cc}\p{Cf}\p{Variation_Selector}]/gu, '')
  )

// The glyph being drawn is put in where the sentence does not have it.
export const buildOwnItems = (
  text: string,
  current: ProofItem,
  findGlyphId: (character: string) => string | null
): ProofItem[] => {
  const items = listCharacters(text).map((character) => ({
    character,
    glyphId:
      character === current.character
        ? current.glyphId
        : findGlyphId(character),
  }))
  if (!items.some(({ glyphId }) => glyphId === current.glyphId)) {
    items.splice(PLACE_IN_GROUP, 0, current)
  }
  return items
}

export interface PlacedItem {
  index: number
  row: number
  x: number
}

const fillRows = (
  widths: number[],
  kerns: number[],
  start: number,
  width: number,
  rows: number
): PlacedItem[] => {
  const placed: PlacedItem[] = []
  let row = 0
  let x = 0
  for (let index = start; index < widths.length; index += 1) {
    const kern = x > 0 ? kerns[index]! : 0
    if (x > 0 && x + kern + widths[index]! > width) {
      row += 1
      x = 0
      if (row >= rows) break
      placed.push({ index, row, x })
    } else {
      x += kern
      placed.push({ index, row, x })
    }
    x += widths[index]!
  }
  return placed
}

// kerns[i] is the distance between item i and the one before it.
export const placeItems = (
  widths: number[],
  kerns: number[],
  current: number,
  width: number,
  rows: number
): PlacedItem[] => {
  const fromStart = fillRows(widths, kerns, 0, width, rows)
  if (current < 0 || fromStart.some(({ index }) => index === current)) {
    return fromStart
  }
  let start = current
  for (let before = 0; start > 0; start -= 1) {
    before += widths[start - 1]!
    if (before > (width * rows) / 2) break
  }
  return fillRows(widths, kerns, start, width, rows)
}
