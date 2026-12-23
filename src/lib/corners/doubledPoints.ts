import { nextKnot, type Contour } from '@/lib/curves/contour'

const isDoubled = (contour: Contour, segment: number) => {
  const [from, to] = [contour.knots[segment]!, nextKnot(contour, segment)]
  return from.x === to.x && from.y === to.y
}

const dropSegment = (
  { path, knots, segments }: Contour,
  segment: number,
  isEndDropped: boolean
): Contour => {
  if (!isEndDropped) {
    return {
      path,
      knots: knots.toSpliced(segment, 1),
      segments: segments.toSpliced(segment, 1),
    }
  }
  const end = (segment + 1) % knots.length
  return {
    path,
    knots: knots.toSpliced(end, 1),
    segments: segments.with(segment, segments[end]!).toSpliced(end, 1),
  }
}

// An arc can take up a whole edge but for less than a unit, which leaves two
// points in one place. Every master must have them, as all need the same points.
export const dropDoubledPoints = (
  originals: Contour[],
  arcs: string[][][]
): { contours: Contour[]; arcIds: string[][][] } => {
  let [contours, arcIds] = [originals, arcs]
  for (let segment = 0; segment < contours[0]!.segments.length; ) {
    const ends = contours.map((contour) => [
      contour.knots[segment]!.id,
      nextKnot(contour, segment).id,
    ])
    const isEnd = ends[0]!.map((id) =>
      arcIds[0]!.some((arc) => id === arc[0] || id === arc.at(-1))
    )
    if (
      contours[0]!.segments.length < 3 ||
      !isEnd.some(Boolean) ||
      !contours.every((contour) => isDoubled(contour, segment))
    ) {
      segment += 1
      continue
    }
    const isEndDropped = !isEnd[0]
    contours = contours.map((contour) =>
      dropSegment(contour, segment, isEndDropped)
    )
    arcIds = arcIds.map((list, master) => {
      const [from, to] = ends[master]!
      const [gone, kept] = isEndDropped ? [to, from] : [from, to]
      return list.map((arc) => [
        ...new Set(arc.map((id) => (id === gone ? kept! : id))),
      ])
    })
    // The points moved up, so look at the same place again.
    segment = Math.max(0, segment - 1)
  }
  return { contours, arcIds }
}
