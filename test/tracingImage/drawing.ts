import type { PixelMap } from '@/lib/tracingImage/inkExtraction'

export type Rect = [x: number, y: number, width: number, height: number]

// A photo of paper: a shadow across it, some grain, and ink in rectangles.
export const drawPicture = (
  width: number,
  height: number,
  ink: Rect[],
  options: {
    ink?: number
    paper?: number
    shadow?: number
    lines?: Rect[]
  } = {}
): PixelMap => {
  const { ink: inkLevel = 30, paper = 240, shadow = 0, lines = [] } = options
  const data = new Uint8ClampedArray(width * height * 4)
  const isIn = (rects: Rect[], x: number, y: number) =>
    rects.some(
      ([rx, ry, w, h]) => x >= rx && x < rx + w && y >= ry && y < ry + h
    )
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const light = 1 - (shadow * (x / width + y / height)) / 2
      const grain = ((x * 7919 + y * 104729) % 9) - 4
      const color = isIn(ink, x, y)
        ? [inkLevel, inkLevel, inkLevel]
        : isIn(lines, x, y)
          ? [225, 130, 130]
          : [paper, paper, paper]
      data.set(
        [...color.map((level) => level * light + grain), 255],
        (y * width + x) * 4
      )
    }
  }
  return { width, height, data }
}

// 王, 三 and 川 of 100 pixels.
export const drawWang = (x: number, y: number): Rect[] => [
  [x, y, 100, 12],
  [x + 10, y + 44, 80, 12],
  [x, y + 88, 100, 12],
  [x + 44, y, 12, 100],
]
export const drawSan = (x: number, y: number): Rect[] => [
  [x, y, 100, 12],
  [x + 10, y + 44, 80, 12],
  [x, y + 88, 100, 12],
]
export const drawChuan = (x: number, y: number): Rect[] => [
  [x, y, 12, 100],
  [x + 44, y, 12, 90],
  [x + 88, y, 12, 100],
]
