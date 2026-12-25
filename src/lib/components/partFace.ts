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
// Others leave half-drawn characters behind, which look like mistakes.
const MAX_MISTAKE_SHARE = 0.02
const MIN_MISTAKES_OF_FORM = 3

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
  const counts = new Map<string, number>()
  let mistakeCount = 0
  for (const { paths, slots, frame } of drawn) {
    const missing = findMissingParts(paths, slots, frame, face) ?? []
    if (missing.length > 0) mistakeCount += 1
    for (const form of new Set(missing.map(({ form }) => form))) {
      counts.set(form, (counts.get(form) ?? 0) + 1)
    }
  }
  if (mistakeCount > drawn.length * MAX_MISTAKE_SHARE) return null
  const unsureForms = [...counts]
    .filter(([, count]) => count >= MIN_MISTAKES_OF_FORM)
    .map(([form]) => form)
  return { ...face, unsureForms: new Set(unsureForms) }
}
