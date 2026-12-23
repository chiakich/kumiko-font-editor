// Pixels of a picture, as ImageData gives them.
export interface PixelMap {
  width: number
  height: number
  data: Uint8ClampedArray
}

// How much ink each pixel holds, from 0 to 255.
export interface InkMap {
  width: number
  height: number
  alpha: Uint8Array
}

const GRID_LONG_SIDE = 160
// Strokes up to this share of the long side are ink; wider areas are paper.
const WIDEST_STROKE = 0.2
const MIN_CONTRAST = 0.13 * 255
const NOISE_SIGMAS = 4
const INK_START = 0.35
const INK_FULL = 0.65

interface Grid {
  columns: number
  rows: number
  values: Float32Array
}

// Coloured lines, as on squared paper, count as lighter than black ink.
const getBrightness = ({ data, width, height }: PixelMap) => {
  const values = new Uint8Array(width * height)
  for (let index = 0; index < values.length; index += 1) {
    const r = data[index * 4]
    const g = data[index * 4 + 1]
    const b = data[index * 4 + 2]
    values[index] = (Math.max(r, g, b) + 0.3 * r + 0.59 * g + 0.11 * b) / 2
  }
  return values
}

const averageRow = (
  source: Float32Array,
  target: Float32Array,
  length: number,
  start: number,
  step: number,
  radius: number
) => {
  let sum = 0
  let count = 0
  for (let index = -radius; index < length; index += 1) {
    const added = index + radius
    if (added < length) {
      sum += source[start + added * step]
      count += 1
    }
    const removed = index - radius - 1
    if (removed >= 0) {
      sum -= source[start + removed * step]
      count -= 1
    }
    if (index >= 0) target[start + index * step] = sum / count
  }
}

const extremeRow =
  (sign: 1 | -1) =>
  (
    source: Float32Array,
    target: Float32Array,
    length: number,
    start: number,
    step: number,
    radius: number
  ) => {
    for (let index = 0; index < length; index += 1) {
      let best = source[start + index * step]
      const last = Math.min(length - 1, index + radius)
      for (let near = Math.max(0, index - radius); near <= last; near += 1) {
        const value = source[start + near * step]
        if ((value - best) * sign > 0) best = value
      }
      target[start + index * step] = best
    }
  }

const filterGrid = (
  { columns, rows, values }: Grid,
  filterRow: typeof averageRow,
  radius: number
): Grid => {
  const across = new Float32Array(values.length)
  for (let row = 0; row < rows; row += 1) {
    filterRow(values, across, columns, row * columns, 1, radius)
  }
  const result = new Float32Array(values.length)
  for (let column = 0; column < columns; column += 1) {
    filterRow(across, result, rows, column, columns, radius)
  }
  return { columns, rows, values: result }
}

const shrink = (
  values: Uint8Array,
  width: number,
  height: number,
  cell: number,
  isPaperOnly: boolean
): Grid => {
  const columns = Math.ceil(width / cell)
  const rows = Math.ceil(height / cell)
  const grid = new Float32Array(columns * rows)
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const xEnd = Math.min(width, (column + 1) * cell)
      const yEnd = Math.min(height, (row + 1) * cell)
      const averageFrom = (lowest: number) => {
        let sum = 0
        let count = 0
        for (let y = row * cell; y < yEnd; y += 1) {
          for (let x = column * cell; x < xEnd; x += 1) {
            const value = values[y * width + x]
            if (value >= lowest) {
              sum += value
              count += 1
            }
          }
        }
        return sum / count
      }
      const average = averageFrom(0)
      grid[row * columns + column] = isPaperOnly
        ? averageFrom(Math.floor(average))
        : average
    }
  }
  return { columns, rows, values: grid }
}

// Ink is the rarer extreme near any place, whatever the light does. In heavy
// characters it is not, but paper is still what is left around them.
const isLightOnDark = (grid: Grid) => {
  const { columns, rows, values } = grid
  const radius = Math.max(2, Math.round(GRID_LONG_SIDE * 0.12))
  const nearby = filterGrid(grid, averageRow, radius)
  let skew = 0
  let size = 0
  for (let index = 0; index < values.length; index += 1) {
    const cube = (values[index] - nearby.values[index]) ** 3
    skew += cube
    size += Math.abs(cube)
  }
  const isEdge = (_: number, index: number) => {
    const column = index % columns
    const row = (index - column) / columns
    return (
      column === 0 || row === 0 || column === columns - 1 || row === rows - 1
    )
  }
  const sorted = [...values].sort((a, b) => a - b)
  const edge = [...values.filter(isEdge)].sort((a, b) => a - b)
  const low = sorted[Math.floor(sorted.length * 0.02)]
  const high = sorted[Math.floor(sorted.length * 0.98)]
  const edgeLight =
    (2 * edge[Math.floor(edge.length / 2)] - low - high) /
    Math.max(1, high - low)
  return (2 * skew) / Math.max(1, size) - edgeLight > 0.5
}

const getPaper = (
  values: Uint8Array,
  width: number,
  height: number,
  cell: number
) => {
  const grid = shrink(values, width, height, cell, true)
  const radius = Math.round(
    (Math.max(grid.columns, grid.rows) * WIDEST_STROKE) / 2
  )
  const closed = filterGrid(
    filterGrid(grid, extremeRow(1), radius),
    extremeRow(-1),
    radius
  )
  return filterGrid(closed, averageRow, 1)
}

const percentile = (histogram: Uint32Array, from: number, share: number) => {
  let total = 0
  for (let level = from; level < 256; level += 1) total += histogram[level]
  let seen = 0
  for (let level = from; level < 256; level += 1) {
    seen += histogram[level]
    if (seen > 0 && seen >= total * share) return level
  }
  return 255
}

export const extractInk = (picture: PixelMap): InkMap => {
  const { width, height } = picture
  const alpha = new Uint8Array(width * height)
  const blank = { width, height, alpha }
  if (alpha.length === 0) return blank

  const cell = Math.max(1, Math.ceil(Math.max(width, height) / GRID_LONG_SIDE))
  const values = getBrightness(picture)
  if (isLightOnDark(shrink(values, width, height, cell, false))) {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = 255 - values[index]
    }
  }

  const paper = getPaper(values, width, height, cell)
  const darkness = new Uint8Array(values.length)
  const histogram = new Uint32Array(256)
  const paperAt = (row: number, column: number) =>
    paper.values[row * paper.columns + column]
  for (let y = 0; y < height; y += 1) {
    const gridY = Math.min(paper.rows - 1, Math.max(0, (y + 0.5) / cell - 0.5))
    const row = Math.floor(gridY)
    const below = Math.min(paper.rows - 1, row + 1)
    for (let x = 0; x < width; x += 1) {
      const gridX = Math.min(
        paper.columns - 1,
        Math.max(0, (x + 0.5) / cell - 0.5)
      )
      const column = Math.floor(gridX)
      const right = Math.min(paper.columns - 1, column + 1)
      const tx = gridX - column
      const ty = gridY - row
      const light =
        (paperAt(row, column) * (1 - tx) + paperAt(row, right) * tx) *
          (1 - ty) +
        (paperAt(below, column) * (1 - tx) + paperAt(below, right) * tx) * ty
      const index = y * width + x
      const level = Math.max(0, 255 * (1 - values[index] / Math.max(1, light)))
      darkness[index] = level
      histogram[darkness[index]] += 1
    }
  }

  // More than half of a heavy character is ink.
  const darkest = percentile(histogram, 0, 0.98)
  const paperHistogram =
    percentile(histogram, 0, 0.5) > darkest / 2
      ? histogram.map((count, level) => (level < darkest / 2 ? count : 0))
      : histogram
  const paperLevel = percentile(paperHistogram, 0, 0.5)
  const spread = new Uint32Array(256)
  for (let level = 0; level < 256; level += 1) {
    spread[Math.abs(level - paperLevel)] += paperHistogram[level]
  }
  const noise = 1.48 * percentile(spread, 0, 0.5) * NOISE_SIGMAS
  const floor = Math.min(
    254,
    Math.ceil(paperLevel + Math.max(noise, MIN_CONTRAST / 2))
  )
  const hasInk = histogram.some((count, level) => level >= floor && count > 0)
  const contrast = percentile(histogram, floor, 0.9) - paperLevel
  if (!hasInk || contrast < MIN_CONTRAST) return blank

  const start = Math.max(floor, paperLevel + contrast * INK_START)
  const full = Math.max(start + 8, paperLevel + contrast * INK_FULL)
  for (let index = 0; index < alpha.length; index += 1) {
    alpha[index] = Math.round(
      255 * Math.min(1, Math.max(0, (darkness[index] - start) / (full - start)))
    )
  }
  return blank
}
