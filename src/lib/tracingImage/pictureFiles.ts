import type { InkMap, PixelMap } from '@/lib/tracingImage/inkExtraction'
import type { PixelBox } from '@/lib/tracingImage/inkShapes'

export const SHEET_LONG_SIDE = 2400
export const CHARACTER_LONG_SIDE = 1200

const makeCanvas = (width: number, height: number, isRead = true) => {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d', {
    willReadFrequently: isRead,
  })
  if (!context) throw new Error('No canvas')
  return { canvas, context }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('No picture'))),
      type,
      quality
    )
  )

// Browsers draw an SVG without a size at 300 pixels or not at all.
const enlargeSvg = async (file: Blob) => {
  const { documentElement: svg } = new DOMParser().parseFromString(
    await file.text(),
    'image/svg+xml'
  )
  const read = (name: string) => {
    const value = svg.getAttribute(name) ?? ''
    return value.endsWith('%') ? 0 : parseFloat(value) || 0
  }
  const viewBox = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const width = viewBox[2] || read('width')
  const height = viewBox[3] || read('height')
  if (!(width > 0 && height > 0)) return file
  if (!svg.hasAttribute('viewBox')) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  }
  const scale = CHARACTER_LONG_SIDE / Math.max(width, height)
  svg.setAttribute('width', String(width * scale))
  svg.setAttribute('height', String(height * scale))
  return new Blob([new XMLSerializer().serializeToString(svg)], {
    type: file.type,
  })
}

// An <img> also turns photos upright and reads SVG.
const decode = async (file: Blob) => {
  const blob = file.type === 'image/svg+xml' ? await enlargeSvg(file) : file
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('Empty picture')
    }
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Light drawings on a clear background would vanish on white paper.
const getPaperColor = ({ data }: PixelMap) => {
  let clear = 0
  let light = 0
  let solid = 0
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 32) clear += 1
    else if (data[index + 3] > 224) {
      solid += 1
      light += (data[index] + data[index + 1] + data[index + 2]) / 3
    }
  }
  return clear * 20 > data.length / 4 && light > solid * 160 ? '#000' : '#fff'
}

export interface Sheet {
  canvas: HTMLCanvasElement
  pixels: PixelMap
  // The place around a box as sharp as the file has it, if the sheet is not.
  readDetail: (box: PixelBox) => { pixels: PixelMap; box: PixelBox } | null
}

const readDetail = (
  image: HTMLImageElement,
  paper: string,
  sheetScale: number,
  box: PixelBox
) => {
  const side = Math.max(box.width, box.height)
  const margin = side * 0.3
  const scale = Math.min(1 / sheetScale, (CHARACTER_LONG_SIDE * 1.25) / side)
  if (scale <= 1) return null
  const x = Math.max(0, box.x - margin)
  const y = Math.max(0, box.y - margin)
  const { canvas, context } = makeCanvas(
    (Math.min(image.naturalWidth * sheetScale, box.x + box.width + margin) -
      x) *
      scale,
    (Math.min(image.naturalHeight * sheetScale, box.y + box.height + margin) -
      y) *
      scale
  )
  context.fillStyle = paper
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(
    image,
    -x * scale,
    -y * scale,
    image.naturalWidth * sheetScale * scale,
    image.naturalHeight * sheetScale * scale
  )
  return {
    pixels: context.getImageData(0, 0, canvas.width, canvas.height),
    box: {
      x: (box.x - x) * scale,
      y: (box.y - y) * scale,
      width: box.width * scale,
      height: box.height * scale,
    },
  }
}

export const readSheet = async (blob: Blob): Promise<Sheet> => {
  const image = await decode(blob)
  const scale = Math.min(
    1,
    SHEET_LONG_SIDE / Math.max(image.naturalWidth, image.naturalHeight)
  )
  const { canvas, context } = makeCanvas(
    image.naturalWidth * scale,
    image.naturalHeight * scale
  )
  const { width, height } = canvas
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, height)
  context.globalCompositeOperation = 'destination-over'
  const paper = getPaperColor(context.getImageData(0, 0, width, height))
  context.fillStyle = paper
  context.fillRect(0, 0, width, height)
  return {
    canvas,
    pixels: context.getImageData(0, 0, width, height),
    readDetail: (box) =>
      scale < 1 ? readDetail(image, paper, scale, box) : null,
  }
}

export const writeSheet = ({ canvas }: Sheet) =>
  toBlob(canvas, 'image/jpeg', 0.9)

export const writeInk = async (ink: InkMap) => {
  const { canvas, context } = makeCanvas(ink.width, ink.height)
  const pixels = context.createImageData(ink.width, ink.height)
  for (let index = 0; index < ink.alpha.length; index += 1) {
    pixels.data[index * 4 + 3] = ink.alpha[index]
  }
  context.putImageData(pixels, 0, 0)
  const scale = CHARACTER_LONG_SIDE / Math.max(ink.width, ink.height)
  if (scale >= 1) return toBlob(canvas, 'image/png')
  const small = makeCanvas(ink.width * scale, ink.height * scale)
  small.context.imageSmoothingQuality = 'high'
  small.context.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height)
  return toBlob(small.canvas, 'image/png')
}

export const readInk = async (blob: Blob, color: string) => {
  const image = await decode(blob)
  const { canvas, context } = makeCanvas(
    image.naturalWidth,
    image.naturalHeight,
    false
  )
  context.drawImage(image, 0, 0)
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = color
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}
