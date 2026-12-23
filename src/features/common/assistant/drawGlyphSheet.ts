import type { PathData } from '@/domain'
import type { Rect } from '@/lib/components/componentAssembly'
import type { GlyphPreviewShape } from '@/lib/glyph/glyphPreviewData'

interface SheetMark {
  x: number
  y: number
  text: string
  kind: 'piece' | 'point' | 'handle'
}

export interface SheetGlyph {
  label: string
  width: number
  shapes: GlyphPreviewShape[]
  isPale?: boolean
  marks?: SheetMark[]
  // Shows only this area, enlarged.
  view?: Rect
}

interface SheetOptions {
  top: number
  bottom: number
  guides: boolean
  size?: number
  columns?: number
}

const MAX_COLUMNS = 6
const LABEL_PX = 22
const VIEW_MARGIN = 1.25
const MARK_STYLES = {
  piece: { color: '#c5221f', fontSize: 14 },
  point: { color: '#174ea6', fontSize: 11 },
  handle: { color: '#137333', fontSize: 11 },
}

export const markPieces = (pieces: PathData[][]): SheetMark[] =>
  pieces.map(([outline], index) => {
    const corner = outline!.nodes.reduce((best, node) =>
      node.x - node.y < best.x - best.y ? node : best
    )
    return { x: corner.x, y: corner.y, text: String(index + 1), kind: 'piece' }
  })

const escapeXml = (text: string) =>
  text
    // XML has no way to write these, not even escaped.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']/g, (character) => `&#${character.codePointAt(0)!};`)

const drawCell = (
  { label, width, shapes, isPale, marks = [], view }: SheetGlyph,
  { top, bottom, guides }: SheetOptions,
  {
    x,
    y,
    size,
    scale: usual,
  }: { x: number; y: number; size: number; scale: number }
) => {
  const emHeight = top - bottom
  const shown = view ?? { xMin: 0, xMax: width, yMin: bottom, yMax: top }
  const scale = view
    ? size /
      (VIEW_MARGIN *
        Math.max(view.xMax - view.xMin, view.yMax - view.yMin, emHeight / 20))
    : usual
  const left = (size - (shown.xMin + shown.xMax) * scale) / 2
  const baseline = (size + (shown.yMin + shown.yMax) * scale) / 2
  const guideLines = guides
    ? `<rect x="0" y="${bottom}" width="${width}" height="${emHeight}" fill="none" stroke="#8ab4f8" vector-effect="non-scaling-stroke"/><path d="M0 0H${width}" stroke="#f28b82" vector-effect="non-scaling-stroke"/>`
    : ''
  const outlines = shapes
    .map(
      ({ d, transform }) =>
        `<path d="${escapeXml(d)}"${transform ? ` transform="${transform}"` : ''}/>`
    )
    .join('')
  const numbers = marks
    .map((mark) => {
      const [markX, markY] = [left + mark.x * scale, baseline - mark.y * scale]
      const { color, fontSize } = MARK_STYLES[mark.kind]
      const dot =
        mark.kind === 'piece'
          ? ''
          : `<circle cx="${markX}" cy="${markY}" r="3" fill="${mark.kind === 'point' ? color : '#fff'}" stroke="${color}"/>`
      return `${dot}<text x="${markX + 4}" y="${markY - 4}" font-size="${fontSize}" font-weight="bold" font-family="sans-serif" fill="${color}" stroke="#fff" stroke-width="3" paint-order="stroke">${escapeXml(mark.text)}</text>`
    })
    .join('')
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}"><g transform="matrix(${scale} 0 0 ${-scale} ${left} ${baseline})">${guideLines}<g fill="${isPale ? '#c4c4c4' : '#000'}">${outlines}</g></g>${numbers}</svg><text x="${x + size / 2}" y="${y + size + 15}" font-size="13" font-family="sans-serif" fill="#555" text-anchor="middle">${escapeXml(label)}</text>`
}

export const buildGlyphSheetSvg = (
  glyphs: SheetGlyph[],
  options: SheetOptions
) => {
  const size =
    options.size ?? (glyphs.length === 1 ? 640 : glyphs.length <= 6 ? 320 : 220)
  const columns = Math.min(
    glyphs.length,
    options.columns ?? (glyphs.length === 4 ? 2 : MAX_COLUMNS)
  )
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
