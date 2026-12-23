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
  text.replace(
    /[&<>"']/g,
    (character) => `&#${character.codePointAt(0)!.toString()};`
  )

const drawCell = (
  { label, width, shapes }: SheetGlyph,
  { top, bottom, guides }: SheetOptions,
  { x, y, size }: { x: number; y: number; size: number }
) => {
  const emHeight = top - bottom
  const margin = emHeight * 0.12
  const scale =
    size / Math.max(emHeight + margin * 2, Math.max(width, 0) + margin * 2)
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
  const width = columns * size
  const height = Math.ceil(glyphs.length / columns) * (size + LABEL_PX)
  const cells = glyphs.map((glyph, index) =>
    drawCell(glyph, options, {
      x: (index % columns) * size,
      y: Math.floor(index / columns) * (size + LABEL_PX),
      size,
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
