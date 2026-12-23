// Centre lines as they are written into UFO and Glyphs files, next to the
// contours that they belong to.

import type { PathData, PathStroke, StrokeCut, StrokeNode } from '@/domain'
import { deterministicStringify } from '@/domain'
import {
  describeOutline,
  hasOwnOutline,
  withoutStroke,
} from '@/lib/strokes/stroke'
import { isLineValid } from '@/lib/strokes/strokeLine'

export const STROKES_KEY = 'com.kumiko.fontEditor.strokes'

const CUTS: readonly StrokeCut[] = ['square', 'level', 'round']
const MAX_WEIGHT = 10000

const writeLine = (line: StrokeNode[]) =>
  line
    .map(({ x, y, kind, smooth }) => {
      const mark = kind === 'offcurve' ? 'h' : smooth ? 's' : ''
      return `${x},${y}${mark}`
    })
    .join(' ')

const NODE = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)([hs]?)$/

const readLine = (text: unknown): StrokeNode[] | null => {
  if (typeof text !== 'string') return null
  const line: StrokeNode[] = []
  for (const part of text.split(' ')) {
    const match = NODE.exec(part)
    if (!match) return null
    line.push({
      x: Number(match[1]),
      y: Number(match[2]),
      kind: match[3] === 'h' ? 'offcurve' : 'oncurve',
      ...(match[3] === 's' ? { smooth: true } : {}),
    })
  }
  return isLineValid(line) ? line : null
}

const readNumber = (value: unknown, min: number, max: number) => {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && number >= min && number <= max
    ? number
    : null
}

interface StrokeRecord {
  contour: number
  stroke: PathStroke
}

export const readStrokeRecord = (value: unknown): StrokeRecord | null => {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const line = readLine(record.line)
  const contour = readNumber(record.contour, 0, Infinity)
  const x = readNumber(record.weightX, 1, MAX_WEIGHT)
  const y = readNumber(record.weightY, 1, MAX_WEIGHT)
  const startWeight = readNumber(record.startWeight, 0, 100)
  const endWeight = readNumber(record.endWeight, 0, 100)
  const cut = CUTS.find((name) => name === record.cut)
  if (
    !line ||
    contour === null ||
    x === null ||
    y === null ||
    startWeight === null ||
    endWeight === null ||
    !cut ||
    typeof record.outline !== 'string'
  ) {
    return null
  }
  return {
    contour,
    stroke: {
      line,
      weight: { x, y },
      cut,
      startWeight,
      endWeight,
      outline: record.outline,
    },
  }
}

// Gives contours their centre lines back. What does not fit is left alone.
export const attachStrokes = (
  paths: PathData[],
  value: unknown
): PathData[] => {
  const records = (Array.isArray(value) ? value : []).flatMap(
    (item) => readStrokeRecord(item) ?? []
  )
  if (records.length === 0) return paths
  const outlines = paths.map(({ closed, nodes }) =>
    closed && nodes.length > 0 ? describeOutline(nodes) : null
  )
  const strokes = new Map<number, PathStroke>()
  for (const { contour, stroke } of records) {
    const fits = (index: number) =>
      outlines[index] === stroke.outline && !strokes.has(index)
    const index = fits(contour)
      ? contour
      : outlines.findIndex((_, place) => fits(place))
    if (index >= 0) strokes.set(index, stroke)
  }
  return strokes.size === 0
    ? paths
    : paths.map((path, index) =>
        strokes.has(index) ? { ...path, stroke: strokes.get(index)! } : path
      )
}

const isSameStroke = (one?: PathStroke, other?: PathStroke) =>
  one === other ||
  (one !== undefined &&
    other !== undefined &&
    deterministicStringify(one) === deterministicStringify(other))

export const writeStrokeRecord = (
  contour: number,
  { line, weight, cut, startWeight, endWeight, outline }: PathStroke
) => ({
  contour,
  outline,
  line: writeLine(line),
  weightX: weight.x,
  weightY: weight.y,
  cut,
  startWeight,
  endWeight,
})

const listRecords = (paths: PathData[]) =>
  paths.flatMap((path, contour) =>
    path.stroke && hasOwnOutline(path)
      ? [writeStrokeRecord(contour, path.stroke)]
      : []
  )

type Library = Record<string, unknown>

// The library itself when it says the right thing already, so that files keep
// what others wrote.
export const withStrokes = <T extends Library | null | undefined>(
  library: T,
  paths: PathData[]
): T | Library | null => {
  const written = library?.[STROKES_KEY]
  if (written === undefined && !paths.some(({ stroke }) => stroke)) {
    return library
  }
  const read = attachStrokes(paths.map(withoutStroke), written)
  if (paths.every(({ stroke }, i) => isSameStroke(stroke, read[i]!.stroke))) {
    return library
  }
  const records = listRecords(paths)
  if (records.length > 0) {
    return { ...library, [STROKES_KEY]: records }
  }
  if (written === undefined) {
    return library
  }
  const rest: Library = { ...library }
  delete rest[STROKES_KEY]
  return Object.keys(rest).length > 0 ? rest : null
}
