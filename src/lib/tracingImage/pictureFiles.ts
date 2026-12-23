import type { InkMap, PixelMap } from '@/lib/tracingImage/inkExtraction'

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

// An <img> also turns photos upright and reads SVG.
const decode = async (blob: Blob) => {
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
  context.fillStyle = getPaperColor(context.getImageData(0, 0, width, height))
  context.fillRect(0, 0, width, height)
  return { canvas, pixels: context.getImageData(0, 0, width, height) }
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
