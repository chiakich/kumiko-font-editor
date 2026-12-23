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
// Wider areas than this share of the long side can be shadows.
const WIDEST_STROKE = 0.2
// Between neighbours in the grid, and of the light on the paper.
const SOFTEST_EDGE = 0.85
const DARKEST_SHADOW = 0.5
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

const getNeighbours = ({ columns, rows }: Grid, index: number) => {
  const column = index % columns
  const near: number[] = []
  if (column > 0) near.push(index - 1)
  if (column < columns - 1) near.push(index + 1)
  if (index >= columns) near.push(index - columns)
  if (index < columns * (rows - 1)) near.push(index + columns)
  return near
}

const flood = (
  grid: Grid,
  seeds: number[],
  canStep: (from: number, to: number) => boolean
) => {
  const isReached = new Uint8Array(grid.values.length)
  const reached = [...seeds]
  for (const seed of seeds) isReached[seed] = 1
  for (const from of reached) {
    for (const to of getNeighbours(grid, from)) {
      if (isReached[to] || !canStep(from, to)) continue
      isReached[to] = 1
      reached.push(to)
    }
  }
  return { isReached, reached }
}

const getEdge = ({ columns, rows, values }: Grid) =>
  Array.from(values.keys()).filter((index) => {
    const column = index % columns
    const row = (index - column) / columns
    return (
      column === 0 || row === 0 || column === columns - 1 || row === rows - 1
    )
  })

// The level that separates light from dark best, if there are two at all.
const splitLevels = (values: Float32Array) => {
  const histogram = new Uint32Array(256)
  for (const value of values) histogram[Math.round(value)] += 1
  const total = histogram.reduce((sum, count, level) => sum + count * level, 0)
  let below = 0
  let sumBelow = 0
  let best = { level: 0, spread: 0, step: 0 }
  for (let level = 0; level < 255; level += 1) {
    below += histogram[level]
    sumBelow += histogram[level] * level
    const above = values.length - below
    if (below === 0 || above === 0) continue
    const step = (total - sumBelow) / above - sumBelow / below
    const spread = below * above * step ** 2
    if (spread > best.spread) best = { level, spread, step }
  }
  return best.step > 0.3 * 255 ? best.level : null
}

const greatestDivisor = (a: number, b: number): number =>
  b === 0 ? a : greatestDivisor(b, a % b)

// How many cells the convex outline of some cells holds.
const countInOutline = ({ columns }: Grid, cells: number[]) => {
  const points = cells
    .map((index) => [index % columns, Math.floor(index / columns)])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const wrap = (list: number[][]) => {
    const side: number[][] = []
    for (const point of list) {
      while (side.length > 1) {
        const [a, b] = side.slice(-2)
        const turn =
          (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])
        if (turn > 0) break
        side.pop()
      }
      side.push(point)
    }
    return side.slice(0, -1)
  }
  const outline = [...wrap(points), ...wrap(points.reverse())]
  // Pick's theorem.
  return outline.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = outline[(index + 1) % outline.length]
    const steps = greatestDivisor(Math.abs(nextX - x), Math.abs(nextY - y))
    return sum + (x * nextY - y * nextX + steps) / 2
  }, 1)
}

// A frame of one level is the paper, unless it is the desk below the paper:
// then what it surrounds is nearly solid and holds strokes. Joined strokes with
// their counters look the same, but have a less even outline.
const isFramedByLight = (grid: Grid) => {
  const level = splitLevels(grid.values)
  if (level === null) return null
  const edge = getEdge(grid)
  const isLight = (index: number) => grid.values[index] > level
  const light = edge.filter(isLight).length / edge.length
  if (light > 0.08 && light < 0.92) return null
  const isFrameLight = light > 0.5
  const isSame = (index: number) => isLight(index) === isFrameLight
  const { isReached: isFrame } = flood(grid, edge.filter(isSame), (_, to) =>
    isSame(to)
  )
  const seen = new Uint8Array(isFrame)
  let inside = 0
  let largest: number[] = []
  let area = 0
  let strokes = 0
  for (let first = 0; first < seen.length; first += 1) {
    if (seen[first]) continue
    const isHole = isSame(first)
    const { reached } = flood(grid, [first], (_, to) => isSame(to) === isHole)
    for (const index of reached) seen[index] = 1
    inside += reached.length
    if (!isHole) {
      if (reached.length > largest.length) largest = reached
      continue
    }
    const columns = reached.map((index) => index % grid.columns)
    const rows = reached.map((index) => Math.floor(index / grid.columns))
    const width = Math.max(...columns) - Math.min(...columns) + 1
    const height = Math.max(...rows) - Math.min(...rows) + 1
    area += reached.length
    const isStroke =
      reached.length > 20 &&
      (reached.length < width * height * 0.5 ||
        Math.max(width, height) > Math.min(width, height) * 5)
    if (isStroke) strokes += 1
  }
  const mostWritten = strokes >= 4 ? 0.35 : 0.16
  const isDesk =
    strokes > 0 &&
    area < inside * mostWritten &&
    largest.length + area > inside * 0.9 &&
    inside > countInOutline(grid, largest) * (isFrameLight ? 0.97 : 0.93)
  return isDesk ? !isFrameLight : isFrameLight
}

// Ink is the rarer extreme near any place, whatever the light does. In heavy
// characters it is not, but paper is still what is left around them.
const isLightOnDark = (grid: Grid) => {
  const isPaperLight = isFramedByLight(grid)
  if (isPaperLight !== null) return !isPaperLight

  const { values } = grid
  const radius = Math.max(2, Math.round(GRID_LONG_SIDE * 0.12))
  const nearby = filterGrid(grid, averageRow, radius)
  let skew = 0
  let size = 0
  for (let index = 0; index < values.length; index += 1) {
    const cube = (values[index] - nearby.values[index]) ** 3
    skew += cube
    size += Math.abs(cube)
  }
  const sorted = [...values].sort((a, b) => a - b)
  const edge = getEdge(grid)
    .map((index) => values[index])
    .sort((a, b) => a - b)
  const low = sorted[Math.floor(sorted.length * 0.02)]
  const high = sorted[Math.floor(sorted.length * 0.98)]
  const edgeLight =
    (2 * edge[Math.floor(edge.length / 2)] - low - high) /
    Math.max(1, high - low)
  return (2 * skew) / Math.max(1, size) - edgeLight > 0.5
}

// Shadows fade in, ink starts at once: what no gradual way from the light
// paper leads to is a wide stroke and gets the paper around it.
const coverWideInk = (paper: Grid): Grid => {
  const { values } = paper
  const sorted = [...values].sort((a, b) => a - b)
  const light = sorted[Math.floor(sorted.length * 0.9)] * 0.9
  const seeds = Array.from(values.keys()).filter(
    (index) => values[index] >= light
  )
  const { isReached, reached } = flood(paper, seeds, (from, to) => {
    const [a, b] = [values[from], values[to]]
    return Math.min(a, b) > Math.max(a, b) * SOFTEST_EDGE
  })
  const around = new Float32Array(values)
  const known = new Uint8Array(isReached)
  for (let ring = reached; ring.length > 0; ) {
    const next = new Set<number>()
    for (const index of ring) {
      for (const near of getNeighbours(paper, index)) {
        if (!known[near]) next.add(near)
      }
    }
    for (const index of next) {
      const near = getNeighbours(paper, index).filter((other) => known[other])
      around[index] =
        near.reduce((sum, other) => sum + around[other], 0) / near.length
    }
    for (const index of next) known[index] = 1
    ring = [...next]
  }
  return {
    ...paper,
    values: values.map((value, index) =>
      value < around[index] * DARKEST_SHADOW ? around[index] : value
    ),
  }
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
  return filterGrid(coverWideInk(closed), averageRow, 1)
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

  // In a tight crop, half of the pixels can be ink or its soft edge. Grain has
  // as many dark levels, but nothing sets them apart from the others.
  const darkest = percentile(histogram, 0, 0.98)
  const countFrom = (first: number) =>
    histogram.reduce(
      (sum, count, level) => (level < first ? sum : sum + count),
      0
    )
  const dark = countFrom(darkest / 2)
  const isHeavy =
    dark > darkness.length / 4 && countFrom(darkest / 4) < dark * 1.4
  const paperHistogram = isHeavy
    ? histogram.map((count, level) => (level < darkest / 4 ? count : 0))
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
