import type opentype from 'opentype.js'
import { listContours, MAX_DISTANCE } from '@/lib/fontFormats/quadraticContours'
import type { Curve } from '@/lib/overlaps/arrangement'
import { uniteContours } from '@/lib/overlaps/uniteContours'

type Commands = opentype.PathCommand[]

export interface OutlineTarget {
  unitsPerEm: number
  hasTrueTypeOutlines: boolean
}

export type UnitedOutline =
  | { status: 'clean' }
  | { status: 'united'; commands: Commands }
  | { status: 'failed' }

const CODES = ['M', 'L', 'Q', 'C', 'Z'] as const
const VALUES = {
  M: ['x', 'y'],
  L: ['x', 'y'],
  Q: ['x1', 'y1', 'x', 'y'],
  C: ['x1', 'y1', 'x2', 'y2', 'x', 'y'],
  Z: [],
} as const

type Numbers = Float32Array | Float64Array

const pushOutline = (numbers: number[], commands: Commands) => {
  numbers.push(commands.length)
  for (const command of commands) {
    numbers.push(CODES.indexOf(command.type))
    for (const name of VALUES[command.type]) {
      numbers.push((command as unknown as Record<string, number>)[name])
    }
  }
}

const readOutline = (numbers: Numbers, start: number) => {
  const commands: Commands = []
  let at = start + 1
  for (let index = 0; index < numbers[start]; index += 1) {
    const type = CODES[numbers[at]]
    at += 1
    const command: Record<string, unknown> = { type }
    for (const name of VALUES[type]) {
      command[name] = numbers[at]
      at += 1
    }
    commands.push(command as unknown as opentype.PathCommand)
  }
  return { commands, end: at }
}

// Numbers alone go to a worker much faster than objects.
export const packOutlines = (outlines: Commands[]) => {
  const numbers: number[] = []
  for (const commands of outlines) pushOutline(numbers, commands)
  return Float64Array.from(numbers)
}

export const unpackOutlines = (numbers: Numbers) => {
  const outlines: Commands[] = []
  for (let at = 0; at < numbers.length; ) {
    const { commands, end } = readOutline(numbers, at)
    outlines.push(commands)
    at = end
  }
  return outlines
}

// An outline of whole and half units, which takes little memory until the file
// is written.
export type PackedOutline = Float32Array

export const unpackOutline = (outline: PackedOutline) =>
  readOutline(outline, 0).commands

// Most outlines are clean, so only the others are sent back, each after its
// index and size. One without commands has failed.
export const packResults = (results: UnitedOutline[]) => {
  const numbers: number[] = []
  results.forEach((result, index) => {
    if (result.status === 'clean') return
    numbers.push(index, 0)
    const start = numbers.length
    pushOutline(numbers, result.status === 'united' ? result.commands : [])
    numbers[start - 1] = numbers.length - start
  })
  return Float32Array.from(numbers)
}

export const unpackResults = (numbers: Float32Array) => {
  const results: { index: number; outline: PackedOutline }[] = []
  for (let at = 0; at < numbers.length; ) {
    const end = at + 2 + numbers[at + 1]
    results.push({ index: numbers[at], outline: numbers.subarray(at + 2, end) })
    at = end
  }
  return results
}

// The whole units and cubic curves that a CFF table holds. opentype.js rounds
// the steps between points, which moves the points after a fraction.
export const toCffCommands = (commands: Commands): Commands => {
  let x = 0
  let y = 0
  return commands.map((command) => {
    if (command.type === 'Z') return command
    const end = { x: Math.round(command.x), y: Math.round(command.y) }
    const start = { x, y }
    ;({ x, y } = end)
    if (command.type === 'C') {
      return {
        type: 'C',
        x1: Math.round(command.x1),
        y1: Math.round(command.y1),
        x2: Math.round(command.x2),
        y2: Math.round(command.y2),
        ...end,
      }
    }
    if (command.type === 'Q') {
      return {
        type: 'C',
        x1: Math.round((start.x + 2 * command.x1) / 3),
        y1: Math.round((start.y + 2 * command.y1) / 3),
        x2: Math.round((command.x + 2 * command.x1) / 3),
        y2: Math.round((command.y + 2 * command.y1) / 3),
        ...end,
      }
    }
    return { type: command.type, ...end }
  })
}

const isDot = ([x, y, ...rest]: Curve) =>
  rest.every((value, index) => value === (index % 2 === 0 ? x : y))

const listCffCurves = (commands: Commands) => {
  const contours: Curve[][] = []
  let curves: Curve[] = []
  let start = [0, 0]
  let last = start
  const close = () => {
    curves.push([...last, ...start])
    const drawn = curves.filter((curve) => !isDot(curve))
    if (drawn.length > 0) contours.push(drawn)
    curves = []
  }
  for (const command of toCffCommands(commands)) {
    if (command.type === 'Z') continue
    const end = [command.x, command.y]
    if (command.type === 'M') {
      close()
      start = end
    } else if (command.type === 'C') {
      const { x1, y1, x2, y2 } = command
      curves.push([...last, x1, y1, x2, y2, ...end])
    } else {
      curves.push([...last, ...end])
    }
    last = end
  }
  close()
  return contours
}

const listTrueTypeCurves = (commands: Commands, unitsPerEm: number) =>
  listContours(commands, unitsPerEm * MAX_DISTANCE).map((points) => {
    const drawn = points.flatMap((point, index) => {
      const next = points[(index + 1) % points.length]
      return point.onCurve || next.onCurve
        ? [point]
        : [
            point,
            {
              x: (point.x + next.x) / 2,
              y: (point.y + next.y) / 2,
              onCurve: true,
            },
          ]
    })
    const first = drawn.findIndex(({ onCurve }) => onCurve)
    const turned = [...drawn.slice(first), ...drawn.slice(0, first + 1)]
    const curves: Curve[] = []
    let curve = [turned[0].x, turned[0].y]
    for (const { x, y, onCurve } of turned.slice(1)) {
      curve.push(x, y)
      if (!onCurve) continue
      if (!isDot(curve)) curves.push(curve)
      curve = [x, y]
    }
    return curves
  })

const toCommands = (contours: Curve[][]): Commands =>
  contours.flatMap((curves): Commands => {
    const isClosedByLine = curves.at(-1)!.length === 4
    return [
      { type: 'M', x: curves[0][0], y: curves[0][1] },
      ...(isClosedByLine ? curves.slice(0, -1) : curves).map(
        (curve): opentype.PathCommand => {
          const [x, y] = curve.slice(-2)
          const [, , x1, y1, x2, y2] = curve
          if (curve.length === 4) return { type: 'L', x, y }
          return curve.length === 6
            ? { type: 'Q', x1, y1, x, y }
            : { type: 'C', x1, y1, x2, y2, x, y }
        }
      ),
      { type: 'Z' },
    ]
  })

// Works on the numbers that the file will hold, so that rounding them later
// cannot make contours cross again.
export const uniteOutline = (
  commands: Commands,
  { unitsPerEm, hasTrueTypeOutlines }: OutlineTarget
): UnitedOutline => {
  if (commands.length === 0) return { status: 'clean' }
  const result = uniteContours(
    hasTrueTypeOutlines
      ? listTrueTypeCurves(commands, unitsPerEm)
      : listCffCurves(commands)
  )
  return result.status === 'united'
    ? { status: 'united', commands: toCommands(result.contours) }
    : result
}
