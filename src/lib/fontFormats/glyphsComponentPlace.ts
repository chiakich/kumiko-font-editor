import {
  composeComponentMatrix,
  type ComponentMatrix,
} from '@/domain/componentTransform'

// Glyphs 3 has no matrix for a component. It is scaled, turned, slanted and
// then moved.
export interface GlyphsComponentPlace {
  scale?: [number, number]
  angle?: number
  slant?: [number, number]
}

const tangent = (degrees: number) => Math.tan((degrees * Math.PI) / 180)
const toDegrees = (radians: number) => (radians * 180) / Math.PI
const tidy = (value: number) => Number(value.toFixed(5)) || 0

export const readComponentPlace = (
  [x, y]: [number, number],
  { scale = [1, 1], angle = 0, slant = [0, 0] }: GlyphsComponentPlace
): ComponentMatrix => {
  const matrix = composeComponentMatrix({
    x,
    y,
    scaleX: scale[0],
    scaleY: scale[1],
    rotation: angle,
  })
  if (slant[0] === 0 && slant[1] === 0) return matrix
  const { a, b, c, d } = matrix
  const [alongX, alongY] = slant.map(tangent) as [number, number]
  return {
    ...matrix,
    a: a + alongX * b,
    b: b + alongY * a,
    c: c + alongX * d,
    d: d + alongY * c,
  }
}

const splitMatrix = ({
  a,
  b,
  c,
  d,
}: ComponentMatrix): Required<GlyphsComponentPlace> => {
  const size = Math.hypot(a, b) * Math.hypot(c, d)
  if (b === 0 && c === 0) return { scale: [a, d], angle: 0, slant: [0, 0] }
  if (Math.abs(a * c + b * d) <= size * 1e-6) {
    const width = Math.hypot(a, b)
    return {
      scale: [width, (a * d - b * c) / (width || 1)],
      angle: toDegrees(Math.atan2(b, a)),
      slant: [0, 0],
    }
  }
  const slantOf = (along: number, whole: number) =>
    toDegrees(Math.atan(along / whole))
  return a !== 0 && d !== 0
    ? { scale: [a, d], angle: 0, slant: [slantOf(c, d), slantOf(b, a)] }
    : { scale: [b, -c], angle: 90, slant: [slantOf(a, b), slantOf(d, c)] }
}

export const writeComponentPlace = (
  matrix: ComponentMatrix
): GlyphsComponentPlace => {
  const { scale, angle, slant } = splitMatrix(matrix)
  return {
    ...(tidy(scale[0]) !== 1 || tidy(scale[1]) !== 1
      ? { scale: [tidy(scale[0]), tidy(scale[1])] }
      : {}),
    ...(tidy(angle) !== 0 && { angle: tidy(angle) }),
    ...(slant.some((value) => tidy(value) !== 0)
      ? { slant: [tidy(slant[0]), tidy(slant[1])] }
      : {}),
  }
}
