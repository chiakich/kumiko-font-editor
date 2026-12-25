import type { PathData } from '@/domain'
import {
  getPathsBounds,
  mapFontUnitsToGlyphwikiBox,
} from '@/lib/components/componentAssembly'
import {
  findMissingParts,
  type DirectSlot,
  type PartFace,
} from '@/lib/components/missingParts'
import type { PartFrame } from '@/lib/components/partReplacement'
import { unionBoxes } from '@/lib/glyph/glyphwikiComposition'

// A finished character of the font.
export interface FaceSample {
  paths: PathData[]
  slots: DirectSlot[]
  frame: PartFrame
}

export const MIN_FACE_SAMPLES = 100
// One can be the half-drawn character of someone else.
const MAX_MISTAKES = 1

const medianOf = (values: number[]) =>
  [...values].sort((left, right) => left - right)[values.length >> 1]!

const fitAxis = (from: [number, number][], to: [number, number][]) => {
  const [fromStart, fromEnd, toStart, toEnd] = [from, to].flatMap((spans) => [
    medianOf(spans.map(([start]) => start)),
    medianOf(spans.map(([, end]) => end)),
  ]) as [number, number, number, number]
  const scale = (toEnd - toStart) / (fromEnd - fromStart)
  return { scale, offset: toStart - fromStart * scale }
}

// Null when the finished characters show that the parts cannot be told.
export const measurePartFace = (samples: FaceSample[]): PartFace | null => {
  const drawn = samples.flatMap((sample) => {
    const ink = getPathsBounds(sample.paths)
    if (!ink || sample.slots.length === 0) return []
    const { advanceWidth, verticalBox } = sample.frame
    return {
      ...sample,
      place: unionBoxes(sample.slots.map(({ box }) => box)),
      ink: mapFontUnitsToGlyphwikiBox(ink, advanceWidth, verticalBox),
    }
  })
  if (drawn.length < MIN_FACE_SAMPLES) return null
  const face: PartFace = {
    x: fitAxis(
      drawn.map(({ place }) => [place.x1, place.x2]),
      drawn.map(({ ink }) => [ink.x1, ink.x2])
    ),
    y: fitAxis(
      drawn.map(({ place }) => [place.y1, place.y2]),
      drawn.map(({ ink }) => [ink.y1, ink.y2])
    ),
    unsureForms: new Set(),
  }
  if (!(face.x.scale > 0 && face.y.scale > 0)) return null
  const mistakes = drawn.flatMap(({ paths, slots, frame }) => {
    const missing = findMissingParts(paths, slots, frame, face) ?? []
    return missing.length > 0 ? [missing] : []
  })
  return mistakes.length > MAX_MISTAKES
    ? null
    : {
        ...face,
        unsureForms: new Set(mistakes.flat().map(({ form }) => form)),
      }
}
