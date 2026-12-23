import type { Bounds } from '@/lib/tracingImage/placement'

interface MeasuredCharacter extends Bounds {
  advance: number
}

const FULL_CHARACTERS = ['國', '永', '東']
const UNASSIGNED = '\u{10fffd}'
const FONT_SIZE = 1000
const FULL_SIZE = 0.9

const measure = (
  context: CanvasRenderingContext2D,
  character: string
): MeasuredCharacter => {
  const metrics = context.measureText(character)
  return {
    xMin: -metrics.actualBoundingBoxLeft / FONT_SIZE,
    xMax: metrics.actualBoundingBoxRight / FONT_SIZE,
    yMin: -metrics.actualBoundingBoxDescent / FONT_SIZE,
    yMax: metrics.actualBoundingBoxAscent / FONT_SIZE,
    advance: metrics.width / FONT_SIZE,
  }
}

const isDrawn = ({ xMin, xMax, yMin, yMax, advance }: MeasuredCharacter) =>
  xMax - xMin > 0.01 && yMax - yMin > 0.01 && advance > 0

const isSame = (a: MeasuredCharacter, b: MeasuredCharacter) =>
  Math.abs(a.xMin - b.xMin) +
    Math.abs(a.xMax - b.xMax) +
    Math.abs(a.yMin - b.yMin) +
    Math.abs(a.yMax - b.yMax) <
  0.004

// How large 丶, 口 or a comma usually is and where it sits, which a picture of
// it alone cannot tell. The fonts of the system know. Null for full characters.
export const getUsualPlace = (
  character: string,
  options: {
    isHan: boolean
    face: Bounds
    advance: number
    unitsPerEm: number
  },
  context = document.createElement('canvas').getContext('2d')
): Bounds | null => {
  if (!context) return null
  context.font = `${FONT_SIZE}px sans-serif`
  const own = measure(context, character)
  if (!isDrawn(own) || isSame(own, measure(context, UNASSIGNED))) return null

  const { isHan, face, advance, unitsPerEm } = options
  if (!isHan) {
    const scaleX = advance > 0 ? advance / own.advance : unitsPerEm
    return {
      xMin: own.xMin * scaleX,
      xMax: own.xMax * scaleX,
      yMin: own.yMin * unitsPerEm,
      yMax: own.yMax * unitsPerEm,
    }
  }
  const full = FULL_CHARACTERS.map((sample) => measure(context, sample))
  if (!full.every(isDrawn)) return null
  const xMin = Math.min(...full.map((box) => box.xMin))
  const yMin = Math.min(...full.map((box) => box.yMin))
  const width = Math.max(...full.map((box) => box.xMax)) - xMin
  const height = Math.max(...full.map((box) => box.yMax)) - yMin
  if (
    own.xMax - own.xMin > width * FULL_SIZE ||
    own.yMax - own.yMin > height * FULL_SIZE
  ) {
    return null
  }
  const scaleX = (face.xMax - face.xMin) / width
  const scaleY = (face.yMax - face.yMin) / height
  return {
    xMin: face.xMin + (own.xMin - xMin) * scaleX,
    xMax: face.xMin + (own.xMax - xMin) * scaleX,
    yMin: face.yMin + (own.yMin - yMin) * scaleY,
    yMax: face.yMin + (own.yMax - yMin) * scaleY,
  }
}
