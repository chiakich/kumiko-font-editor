import {
  extensionHanStack,
  glyphStack,
  isExtensionHan,
} from '@/design/typography'

const SIZE = 24
const COLUMNS = 16

const known = new Map<string, number>()

// How dark a system font draws each character. The glyph being drawn may be
// too dark itself, so its own ink cannot tell which characters are alike.
export const measureDensities = (
  characters: string[]
): ReadonlyMap<string, number> => {
  const missing = [...new Set(characters)].filter((char) => !known.has(char))
  if (missing.length === 0) return known

  const canvas = document.createElement('canvas')
  canvas.width = COLUMNS * SIZE
  canvas.height = Math.ceil(missing.length / COLUMNS) * SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return known
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  missing.forEach((character, index) => {
    const stack = isExtensionHan(character) ? extensionHanStack : glyphStack
    context.font = `${SIZE * 0.8}px ${stack}`
    context.fillText(
      character,
      ((index % COLUMNS) + 0.5) * SIZE,
      (Math.floor(index / COLUMNS) + 0.5) * SIZE
    )
  })
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)?.data
  if (!pixels) return known
  const ink = new Array<number>(missing.length).fill(0)
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] === 0) continue
    const pixel = (index - 3) / 4
    const column = Math.floor((pixel % canvas.width) / SIZE)
    const row = Math.floor(pixel / canvas.width / SIZE)
    ink[row * COLUMNS + column]! += pixels[index]!
  }
  missing.forEach((character, index) => known.set(character, ink[index]!))
  return known
}
