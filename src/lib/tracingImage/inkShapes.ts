import {
  extractInk,
  type InkMap,
  type PixelMap,
} from '@/lib/tracingImage/inkExtraction'

// In pixels, from the top left corner.
export interface PixelBox {
  x: number
  y: number
  width: number
  height: number
}

interface Shape extends PixelBox {
  label: number
}

const INK_THRESHOLD = 32
const SEARCH_LONG_SIDE = 1200
const MAX_SHAPES = 1500
// A character is about square, but no two are the same size.
const CHARACTER_ROOM = 1.15

const right = (box: PixelBox) => box.x + box.width
const bottom = (box: PixelBox) => box.y + box.height
const longSide = ({ width, height }: { width: number; height: number }) =>
  Math.max(width, height)
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

export const uniteBoxes = (boxes: PixelBox[]): PixelBox | null => {
  if (boxes.length === 0) return null
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map(right)) - x,
    height: Math.max(...boxes.map(bottom)) - y,
  }
}

const findShapes = ({ width, height, alpha }: InkMap) => {
  const labels = new Int32Array(alpha.length)
  const waiting: number[] = []
  const shapes: Shape[] = []
  for (let first = 0; first < alpha.length; first += 1) {
    if (alpha[first] < INK_THRESHOLD || labels[first]) continue
    const label = shapes.length + 1
    let xMin = width
    let xMax = 0
    let yMin = height
    let yMax = 0
    labels[first] = label
    waiting.push(first)
    while (waiting.length > 0) {
      const index = waiting.pop()!
      const x = index % width
      const y = (index - x) / width
      xMin = Math.min(xMin, x)
      xMax = Math.max(xMax, x)
      yMin = Math.min(yMin, y)
      yMax = Math.max(yMax, y)
      for (let ny = Math.max(0, y - 1); ny <= y + 1 && ny < height; ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= x + 1 && nx < width; nx += 1) {
          const near = ny * width + nx
          if (!labels[near] && alpha[near] >= INK_THRESHOLD) {
            labels[near] = label
            waiting.push(near)
          }
        }
      }
    }
    shapes.push({
      label,
      x: xMin,
      y: yMin,
      width: xMax - xMin + 1,
      height: yMax - yMin + 1,
    })
  }
  return { labels, shapes }
}

const shrinkInk = (ink: InkMap, cell: number): InkMap => {
  if (cell === 1) return ink
  const width = Math.ceil(ink.width / cell)
  const height = Math.ceil(ink.height / cell)
  const sums = new Uint32Array(width * height)
  for (let y = 0; y < ink.height; y += 1) {
    const row = Math.floor(y / cell) * width
    for (let x = 0; x < ink.width; x += 1) {
      sums[row + Math.floor(x / cell)] += ink.alpha[y * ink.width + x]
    }
  }
  return {
    width,
    height,
    alpha: Uint8Array.from(sums, (sum) => Math.min(255, sum / cell ** 2)),
  }
}

const gapBetween = (a: PixelBox, b: PixelBox) =>
  Math.max(0, a.x - right(b), b.x - right(a), a.y - bottom(b), b.y - bottom(a))

// Joins what is nearest first, as long as it still fits in one character.
const groupBySize = (shapes: PixelBox[], size: number) => {
  const pairs: Array<[gap: number, a: number, b: number]> = []
  for (let a = 0; a < shapes.length; a += 1) {
    for (let b = a + 1; b < shapes.length; b += 1) {
      const gap = gapBetween(shapes[a], shapes[b])
      if (gap <= size / 2) pairs.push([gap, a, b])
    }
  }
  pairs.sort((first, second) => first[0] - second[0])
  const parent = shapes.map((_, index) => index)
  const boxes = shapes.map((shape) => ({ box: shape as PixelBox, gap: 0 }))
  const rootOf = (index: number) => {
    let root = index
    while (parent[root] !== root) root = parent[root]
    parent[index] = root
    return root
  }
  for (const [gap, a, b] of pairs) {
    const [rootA, rootB] = [rootOf(a), rootOf(b)]
    if (rootA === rootB) continue
    const box = uniteBoxes([boxes[rootA].box, boxes[rootB].box])!
    if (longSide(box) > size * CHARACTER_ROOM) continue
    parent[rootB] = rootA
    boxes[rootA] = { box, gap }
  }
  return boxes.filter((_, index) => parent[index] === index)
}

const scoreGroups = (groups: Array<{ box: PixelBox; gap: number }>) => {
  const size = median(groups.map(({ box }) => longSide(box)))
  const characters = groups.filter(({ box }) => longSide(box) > size * 0.3)
  const even = characters.filter(
    ({ box }) =>
      longSide(box) > size * 0.7 &&
      longSide(box) < size * 1.4 &&
      Math.min(box.width, box.height) > size * 0.6
  )
  const gap = median(
    characters.map(({ box }, index) =>
      Math.min(
        ...characters.map((other, otherIndex) =>
          index === otherIndex ? Infinity : gapBetween(box, other.box)
        )
      )
    )
  )
  const inside = median(characters.map((group) => group.gap))
  return {
    size,
    gap,
    count: characters.length,
    evenShare: even.length / characters.length,
    score:
      (even.length / characters.length) * (gap / (gap + inside + size * 0.02)),
  }
}

const inReadingOrder = (boxes: PixelBox[], size: number) => {
  const rows: PixelBox[][] = []
  const middle = (box: PixelBox) => box.y + box.height / 2
  for (const box of [...boxes].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.at(-1)
    if (row && middle(box) - middle(row[0]) < size / 2) row.push(box)
    else rows.push([box])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x))
}

// One box when the picture shows one character, none when it cannot tell.
export const findCharacters = (picture: PixelMap): PixelBox[] => {
  const cell = Math.max(1, Math.ceil(longSide(picture) / SEARCH_LONG_SIDE))
  const ink = shrinkInk(extractInk(picture), cell)
  const toPicture = (box: PixelBox): PixelBox => {
    const x = box.x * cell
    const y = box.y * cell
    return {
      x,
      y,
      width: Math.min(picture.width - x, box.width * cell),
      height: Math.min(picture.height - y, box.height * cell),
    }
  }
  const dust = Math.max(2, longSide(ink) / 400)
  const shapes = findShapes(ink).shapes.filter((box) => longSide(box) > dust)
  const all = uniteBoxes(shapes)
  if (!all || shapes.length > MAX_SHAPES) return []

  let best: ReturnType<typeof scoreGroups> | null = null
  const smallest = Math.max(8, median(shapes.map(longSide)) / 2)
  for (let size = longSide(all) / 1.5; size > smallest; size /= 1.12) {
    const score = scoreGroups(groupBySize(shapes, size))
    if (!best || score.score > best.score) best = score
  }
  const isSheet =
    best !== null &&
    best.evenShare >= 0.5 &&
    (best.count >= 8 ||
      (best.count >= 4 && best.gap > best.size * 0.12) ||
      (best.count >= 2 &&
        longSide(all) > Math.min(all.width, all.height) * 1.6))
  if (!best || !isSheet) return [toPicture(all)]

  const characters = groupBySize(shapes, best.size)
    .map(({ box }) => box)
    .filter((box) => longSide(box) > best.size * 0.15)
  return inReadingOrder(characters, best.size).map(toPicture)
}

const clampBox = (box: PixelBox, { width, height }: PixelMap): PixelBox => {
  const x = Math.min(width, Math.max(0, Math.floor(box.x)))
  const y = Math.min(height, Math.max(0, Math.floor(box.y)))
  return {
    x,
    y,
    width: Math.min(width, Math.max(x, Math.ceil(right(box)))) - x,
    height: Math.min(height, Math.max(y, Math.ceil(bottom(box)))) - y,
  }
}

const cropPixels = (picture: PixelMap, box: PixelBox): PixelMap => {
  const data = new Uint8ClampedArray(box.width * box.height * 4)
  for (let y = 0; y < box.height; y += 1) {
    const start = ((box.y + y) * picture.width + box.x) * 4
    data.set(
      picture.data.subarray(start, start + box.width * 4),
      y * box.width * 4
    )
  }
  return { width: box.width, height: box.height, data }
}

const cropInk = (ink: InkMap, box: PixelBox): InkMap => {
  const alpha = new Uint8Array(box.width * box.height)
  for (let y = 0; y < box.height; y += 1) {
    const start = (box.y + y) * ink.width + box.x
    alpha.set(ink.alpha.subarray(start, start + box.width), y * box.width)
  }
  return { width: box.width, height: box.height, alpha }
}

// The ends of neighbours and ruled lines that reach a little into the box.
const isOverhang = (shape: PixelBox, box: PixelBox, picture: PixelMap) => {
  const depthX = box.width * 0.12
  const depthY = box.height * 0.12
  return (
    (shape.x === 0 && box.x > 0 && shape.width < depthX) ||
    (shape.y === 0 && box.y > 0 && shape.height < depthY) ||
    (right(shape) === box.width &&
      right(box) < picture.width &&
      shape.width < depthX) ||
    (bottom(shape) === box.height &&
      bottom(box) < picture.height &&
      shape.height < depthY)
  )
}

export interface CutCharacter {
  box: PixelBox
  ink: InkMap
}

export const cutCharacter = (
  picture: PixelMap,
  roughBox: PixelBox
): CutCharacter | null => {
  const box = clampBox(roughBox, picture)
  if (box.width < 2 || box.height < 2) return null
  // The paper around it tells ink from shadow.
  const margin = longSide(box) / 4
  const around = clampBox(
    {
      x: box.x - margin,
      y: box.y - margin,
      width: box.width + margin * 2,
      height: box.height + margin * 2,
    },
    picture
  )
  const ink = cropInk(extractInk(cropPixels(picture, around)), {
    ...box,
    x: box.x - around.x,
    y: box.y - around.y,
  })
  const { labels, shapes } = findShapes(ink)
  const dust = longSide(box) * 0.012
  const solid = shapes.filter((shape) => longSide(shape) > dust)
  const inner = solid.filter((shape) => !isOverhang(shape, box, picture))
  const kept = inner.length > 0 ? inner : solid
  const inkBox = uniteBoxes(kept)
  if (!inkBox) return null

  const keptLabels = new Set(kept.map(({ label }) => label))
  for (let index = 0; index < labels.length; index += 1) {
    if (labels[index] && !keptLabels.has(labels[index])) ink.alpha[index] = 0
  }
  return {
    box: { ...inkBox, x: inkBox.x + box.x, y: inkBox.y + box.y },
    ink: cropInk(ink, inkBox),
  }
}
