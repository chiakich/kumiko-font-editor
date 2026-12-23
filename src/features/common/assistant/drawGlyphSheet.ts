import type { GlyphPreviewShape } from '@/lib/glyph/glyphPreviewData'

export interface SheetGlyph {
  label: string
  width: number
  shapes: GlyphPreviewShape[]
}

interface SheetOptions {
  top: number
  bottom: number
  guides: boolean
}

const MAX_COLUMNS = 6
const LABEL_PX = 22

const escapeXml = (text: string) =>
  text
    // XML has no way to write these, not even escaped.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']/g, (character) => `&#${character.codePointAt(0)!};`)

const drawCell = (
  { label, width, shapes }: SheetGlyph,
  { top, bottom, guides }: SheetOptions,
  { x, y, size, scale }: { x: number; y: number; size: number; scale: number }
) => {
  const emHeight = top - bottom
  const left = x + (size - width * scale) / 2
  const baseline = y + (size + (top + bottom) * scale) / 2
  const guideLines = guides
    ? `<rect x="0" y="${bottom}" width="${width}" height="${emHeight}" fill="none" stroke="#8ab4f8" vector-effect="non-scaling-stroke"/><path d="M0 0H${width}" stroke="#f28b82" vector-effect="non-scaling-stroke"/>`
    : ''
  const outlines = shapes
    .map(
      ({ d, transform }) =>
        `<path d="${escapeXml(d)}"${transform ? ` transform="${transform}"` : ''}/>`
    )
    .join('')
  return `<g transform="matrix(${scale} 0 0 ${-scale} ${left} ${baseline})">${guideLines}<g fill="#000">${outlines}</g></g><text x="${x + size / 2}" y="${y + size + 15}" font-size="13" font-family="sans-serif" fill="#555" text-anchor="middle">${escapeXml(label)}</text>`
}

export const buildGlyphSheetSvg = (
  glyphs: SheetGlyph[],
  options: SheetOptions
) => {
  const size = glyphs.length === 1 ? 640 : glyphs.length <= 6 ? 320 : 220
  const columns = Math.min(glyphs.length, glyphs.length === 4 ? 2 : MAX_COLUMNS)
  const emHeight = options.top - options.bottom
  const widest = Math.max(emHeight, ...glyphs.map((glyph) => glyph.width))
  const scale = size / (widest + emHeight * 0.24)
  const width = columns * size
  const height = Math.ceil(glyphs.length / columns) * (size + LABEL_PX)
  const cells = glyphs.map((glyph, index) =>
    drawCell(glyph, options, {
      x: (index % columns) * size,
      y: Math.floor(index / columns) * (size + LABEL_PX),
      size,
      scale,
    })
  )
  return {
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${cells.join('')}</svg>`,
  }
}

export const drawGlyphSheet = async (
  glyphs: SheetGlyph[],
  options: SheetOptions
) => {
  const { svg, width, height } = buildGlyphSheetSvg(glyphs, options)
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('The picture could not be drawn.'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    return canvas.toDataURL('image/png').split(',')[1]!
  } finally {
    URL.revokeObjectURL(url)
  }
}
