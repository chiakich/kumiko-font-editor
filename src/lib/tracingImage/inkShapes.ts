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
  thickness: number
}

const INK_THRESHOLD = 32
const SEARCH_LONG_SIDE = 1200
const MAX_SHAPES = 1500
const MOST_PIECES = 15
// A character is about square, but no two are the same size.
const CHARACTER_ROOM = 1.15
// Inside a character, as in 二.
const WIDEST_GAP = 0.7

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
    let area = 0
    let outline = 0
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
      let filled = 0
      for (let ny = Math.max(0, y - 1); ny <= y + 1 && ny < height; ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= x + 1 && nx < width; nx += 1) {
          const near = ny * width + nx
          if (alpha[near] >= INK_THRESHOLD) filled += 1
          if (!labels[near] && alpha[near] >= INK_THRESHOLD) {
            labels[near] = label
            waiting.push(near)
          }
        }
      }
      area += 1
      if (filled < 9) outline += 1
    }
    shapes.push({
      label,
      x: xMin,
      y: yMin,
      width: xMax - xMin + 1,
      height: yMax - yMin + 1,
      thickness: (2 * area) / outline,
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

type Pair = [gap: number, a: number, b: number]

const pairShapes = (shapes: PixelBox[], widestGap: number) => {
  const pairs: Pair[] = []
  for (let a = 0; a < shapes.length; a += 1) {
    for (let b = a + 1; b < shapes.length; b += 1) {
      const gap = gapBetween(shapes[a], shapes[b])
      if (gap <= widestGap) pairs.push([gap, a, b])
    }
  }
  return pairs.sort((first, second) => first[0] - second[0])
}

// Joins what is nearest first, as long as it still fits in one character.
const groupBySize = (shapes: PixelBox[], pairs: Pair[], size: number) => {
  const parent = shapes.map((_, index) => index)
  const boxes = shapes.map((shape) => ({ box: shape as PixelBox, gap: 0 }))
  const rootOf = (index: number) => {
    let root = index
    while (parent[root] !== root) root = parent[root]
    parent[index] = root
    return root
  }
  for (const [gap, a, b] of pairs) {
    if (gap > size * WIDEST_GAP) break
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
    largest: Math.max(0, ...characters.map(({ box }) => longSide(box))),
    evenShare: even.length / characters.length,
    score:
      (even.length / characters.length) * (gap / (gap + inside + size * 0.02)),
  }
}

const isInside = (box: PixelBox, outer: PixelBox) =>
  box.x >= outer.x &&
  box.y >= outer.y &&
  right(box) <= right(outer) &&
  bottom(box) <= bottom(outer)

const overlapShare = (a: PixelBox, b: PixelBox) => {
  const width = Math.min(right(a), right(b)) - Math.max(a.x, b.x)
  const height = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)
  return width > 0 && height > 0
    ? (width * height) / Math.min(a.width * a.height, b.width * b.height)
    : 0
}

// Parts of a character that is larger than most on its sheet.
const joinOverlapping = (boxes: PixelBox[], size: number) => {
  const joined: PixelBox[] = []
  for (let box of boxes) {
    for (let index = joined.length - 1; index >= 0; index -= 1) {
      const both = uniteBoxes([box, joined[index]])!
      const isNested =
        isInside(box, joined[index]) || isInside(joined[index], box)
      const isTorn =
        overlapShare(box, joined[index]) >= 0.2 && longSide(both) <= size * 1.7
      if (!isNested && !isTorn) continue
      box = both
      joined.splice(index, 1)
    }
    joined.push(box)
  }
  return joined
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

const findSheet = (shapes: PixelBox[]) => {
  const all = uniteBoxes(shapes)
  if (!all) return null
  // Few characters fall into more pieces, so many pieces are small characters.
  const largest = Math.min(
    longSide(all) / 1.5,
    2 * Math.sqrt((all.width * all.height * MOST_PIECES) / shapes.length)
  )
  const pairs = pairShapes(shapes, largest * WIDEST_GAP)
  let best: ReturnType<typeof scoreGroups> | null = null
  const smallest = Math.max(8, median(shapes.map(longSide)) / 2)
  for (let size = largest; size > smallest; size /= 1.12) {
    const score = scoreGroups(groupBySize(shapes, pairs, size))
    if (score.count > 1 && (!best || score.score > best.score)) best = score
  }
  const isSheet =
    best !== null &&
    best.evenShare >= 0.5 &&
    (best.count >= 8 ||
      (best.count >= 4 &&
        best.gap > best.size * 0.12 &&
        best.largest < best.size * 1.7) ||
      (best.count >= 2 &&
        best.gap > 0 &&
        longSide(all) > Math.min(all.width, all.height) * 1.6))
  if (!best || !isSheet) return null
  const { size } = best
  const boxes = groupBySize(shapes, pairs, size).map(({ box }) => box)
  const characters = joinOverlapping(boxes, size).filter(
    (box) => longSide(box) > size * 0.15
  )
  return { size, characters: inReadingOrder(characters, size) }
}

const countSides = (box: PixelBox, ink: InkMap, near: number) =>
  Number(box.x <= near) +
  Number(box.y <= near) +
  Number(right(box) >= ink.width - near) +
  Number(bottom(box) >= ink.height - near)

// Ruled lines, the desk and dark corners reach the edge of the picture. So do
// strokes in a tight crop, but at few places. Null when it could be both.
const dropSurroundings = (
  ink: InkMap,
  labels: Int32Array,
  shapes: Shape[]
): Shape[] | null => {
  const { width, height } = ink
  const near = Math.ceil(longSide(ink) / 200)
  const labelAt = (x: number, y: number) => labels[y * width + x]
  const [x, y] = [width - 1 - near, height - 1 - near]
  if (x <= near || y <= near) return shapes
  const steps = (length: number) =>
    Array.from({ length: length - near * 2 }, (_, index) => index + near)
  const edge = [
    ...steps(width).map((column) => labelAt(column, near)),
    ...steps(height).map((row) => labelAt(x, row)),
    ...steps(width).map((column) => labelAt(width - 1 - column, y)),
    ...steps(height).map((row) => labelAt(near, height - 1 - row)),
  ]
  const runs = new Map<number, number>()
  edge.forEach((label, index) => {
    if (label && label !== edge.at(index - 1)) {
      runs.set(label, (runs.get(label) ?? 0) + 1)
    }
  })
  const corners = new Set([
    labelAt(near, near),
    labelAt(x, near),
    labelAt(near, y),
    labelAt(x, y),
  ])
  const inner = shapes.filter((shape) => countSides(shape, ink, near) === 0)
  const innerBox = uniteBoxes(inner)
  const isRuled = (shape: Shape) =>
    countSides(shape, ink, near) >= 3 &&
    (runs.get(shape.label) ?? 0) >= 8 &&
    shape.thickness < longSide(ink) * 0.04
  const isSurrounding = (shape: Shape) => {
    const sides = countSides(shape, ink, near)
    if (!corners.has(shape.label) || !innerBox) return false
    // The box of 國 is close to what it holds, a desk is not.
    const room = Math.min(
      innerBox.x,
      innerBox.y,
      width - right(innerBox),
      height - bottom(innerBox)
    )
    return sides < 3
      ? longSide(shape) <= longSide(innerBox)
      : room > longSide(ink) * 0.12 || findSheet(inner) !== null
  }
  const written = shapes.filter((shape) => !isRuled(shape))
  const dropped = written.filter(isSurrounding)
  const kept = written.filter((shape) => !dropped.includes(shape))
  // What is left could be the inside of 國 or a part of 三.
  const isUnclear = dropped.some(
    (outer) =>
      countSides(outer, ink, near) >= 3 ||
      kept.every((shape) => isInside(shape, outer))
  )
  return isUnclear && !findSheet(kept) ? null : kept
}

// What a shadow leaves beside the edge, well away from the character.
const dropEdgeSpots = (shapes: PixelBox[], { width, height }: InkMap) => {
  const isMiddle = (box: PixelBox) =>
    right(box) > width * 0.1 &&
    box.x < width * 0.9 &&
    bottom(box) > height * 0.1 &&
    box.y < height * 0.9
  const middle = uniteBoxes(shapes.filter(isMiddle))
  if (!middle) return shapes
  const size = longSide(middle)
  return shapes.filter(
    (shape) =>
      isMiddle(shape) ||
      longSide(shape) > size / 2 ||
      gapBetween(shape, middle) < size * 0.15
  )
}

// The lines of a table, or the border of a page or seal. Characters like 驚
// hold a row of dots, but their strokes are not thinner than those.
const isTable = (shape: Shape, shapes: Shape[]) => {
  const others = shapes.filter((other) => other !== shape)
  const held = others.filter((other) => isInside(other, shape))
  const sheet = held.length >= 4 ? findSheet(held) : null
  if (
    !sheet ||
    sheet.characters.length < 4 ||
    longSide(shape) <= sheet.size * 2.2
  )
    return false
  const written = held.filter((other) => longSide(other) > sheet.size * 0.3)
  if (
    // Very thin for its size, as in a table that is hardly filled in.
    shape.thickness < longSide(shape) * 0.015 ||
    shape.thickness < median(written.map((other) => other.thickness))
  )
    return true
  const box = uniteBoxes(sheet.characters)!
  return (
    box.width * box.height > shape.width * shape.height * 0.4 &&
    !others.some(
      (other) =>
        !held.includes(other) && longSide(other) > longSide(shape) / 1.6
    )
  )
}

// Printed lines around one character are thinner than its strokes.
const isCell = (shape: Shape, shapes: Shape[]) => {
  const held = shapes.filter(
    (other) => other !== shape && isInside(other, shape)
  )
  const box = uniteBoxes(held)
  if (!box || held.length < shapes.length - 1) return false
  const room = Math.min(
    box.x - shape.x,
    box.y - shape.y,
    right(shape) - right(box),
    bottom(shape) - bottom(box)
  )
  return (
    room > longSide(shape) * 0.06 &&
    shape.thickness < Math.max(...held.map((other) => other.thickness)) / 2
  )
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
  const { labels, shapes: found } = findShapes(ink)
  const solid = found.filter((box) => longSide(box) > dust)
  if (solid.length > MAX_SHAPES) return []
  const shapes = dropSurroundings(ink, labels, solid)
  if (!shapes) return []

  const tables = shapes.filter((shape) => isTable(shape, shapes))
  const written = shapes.filter(
    (shape) => !tables.includes(shape) && !isCell(shape, shapes)
  )
  const sheet = findSheet(written)
  if (sheet) return sheet.characters.map(toPicture)
  const all = uniteBoxes(dropEdgeSpots(written, ink))
  return all ? [toPicture(all)] : []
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
const isOverhang = (shape: PixelBox, part: PixelBox, box: PixelBox) => {
  if (isInside(shape, box)) return false
  const isAtSide = part.x === box.x || right(part) === right(box)
  const isAtEnd = part.y === box.y || bottom(part) === bottom(box)
  return (
    (isAtSide && part.width < box.width * 0.12) ||
    (isAtEnd && part.height < box.height * 0.12)
  )
}

// What of each shape lies in the box.
const findParts = (labels: Int32Array, width: number, box: PixelBox) => {
  const parts = new Map<number, PixelBox>()
  for (let y = box.y; y < bottom(box); y += 1) {
    for (let x = box.x; x < right(box); x += 1) {
      const label = labels[y * width + x]
      if (!label) continue
      const pixel = { x, y, width: 1, height: 1 }
      const part = parts.get(label)
      if (!part) {
        parts.set(label, pixel)
        continue
      }
      part.width = Math.max(right(part), x + 1) - Math.min(part.x, x)
      part.x = Math.min(part.x, x)
      part.height = y + 1 - part.y
    }
  }
  return parts
}

// The same character from a sharper copy of the picture.
export const sharpenCut = (
  cut: CutCharacter,
  detail: { pixels: PixelMap; box: PixelBox } | null
): InkMap => {
  if (!detail) return cut.ink
  const edge = longSide(detail.box) / longSide(cut.box)
  const sharp = cutCharacter(detail.pixels, {
    x: detail.box.x - edge,
    y: detail.box.y - edge,
    width: detail.box.width + edge * 2,
    height: detail.box.height + edge * 2,
  })
  const isSame =
    sharp &&
    Math.abs(sharp.ink.width - detail.box.width) < edge * 4 &&
    Math.abs(sharp.ink.height - detail.box.height) < edge * 4
  return isSame ? sharp.ink : cut.ink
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
  const ink = extractInk(cropPixels(picture, around))
  const inner = { ...box, x: box.x - around.x, y: box.y - around.y }
  const { labels, shapes } = findShapes(ink)
  const parts = findParts(labels, ink.width, inner)
  const dust = longSide(box) * 0.012
  const solid = shapes.flatMap((shape) => {
    const part = parts.get(shape.label)
    return part && longSide(part) > dust ? [{ shape, part }] : []
  })
  const own = solid.filter(({ shape, part }) => !isOverhang(shape, part, inner))
  const kept = own.length > 0 ? own : solid
  const inkBox = uniteBoxes(kept.map(({ part }) => part))
  if (!inkBox) return null

  const keptLabels = new Set(kept.map(({ shape }) => shape.label))
  for (let index = 0; index < labels.length; index += 1) {
    if (labels[index] && !keptLabels.has(labels[index])) ink.alpha[index] = 0
  }
  return {
    box: { ...inkBox, x: inkBox.x + around.x, y: inkBox.y + around.y },
    ink: cropInk(ink, inkBox),
  }
}
