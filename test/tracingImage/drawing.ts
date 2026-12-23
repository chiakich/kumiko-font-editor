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
    grain?: number
    lines?: Rect[]
  } = {}
): PixelMap => {
  const { ink: inkLevel = 30, paper = 240, shadow = 0, lines = [] } = options
  const roughness = options.grain ?? 4
  const data = new Uint8ClampedArray(width * height * 4)
  const isIn = (rects: Rect[], x: number, y: number) =>
    rects.some(
      ([rx, ry, w, h]) => x >= rx && x < rx + w && y >= ry && y < ry + h
    )
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const light = 1 - (shadow * (x / width + y / height)) / 2
      const step = ((x * 7919 + y * 104729) % 9) - 4
      const grain = (step * roughness) / 4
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

// The same picture with edges as soft as a scanner leaves them.
export const soften = ({ width, height, data }: PixelMap): PixelMap => {
  const soft = new Uint8ClampedArray(data)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      let count = 0
      for (let ny = Math.max(0, y - 2); ny <= y + 2 && ny < height; ny += 1) {
        for (let nx = Math.max(0, x - 2); nx <= x + 2 && nx < width; nx += 1) {
          sum += data[(ny * width + nx) * 4]
          count += 1
        }
      }
      const level = sum / count
      soft.set([level, level, level], (y * width + x) * 4)
    }
  }
  return { width, height, data: soft }
}

export const drawFrame = (
  x: number,
  y: number,
  size: number,
  line: number
): Rect[] => [
  [x, y, size, line],
  [x, y + size - line, size, line],
  [x, y, line, size],
  [x + size - line, y, line, size],
]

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

// Joined strokes around narrow counters, like a bold 事 of 200 pixels.
export const drawDense = (x: number, y: number): Rect[] => [
  [x, y + 24, 200, 20],
  [x + 88, y, 24, 200],
  [x + 20, y + 60, 160, 18],
  [x + 20, y + 88, 160, 18],
  [x + 20, y + 116, 160, 18],
  [x + 20, y + 60, 12, 74],
  [x + 168, y + 60, 12, 74],
  [x + 96, y + 40, 8, 30],
  [x + 60, y + 182, 52, 18],
]
