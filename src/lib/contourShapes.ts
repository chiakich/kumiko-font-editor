const isInside = (inner: paper.Path, outer: paper.Path) =>
  inner.curves.every(
    (curve) =>
      outer.contains(curve.point1) && outer.contains(curve.getPointAtTime(0.5))
  )

// Groups the indexes of the contours into shapes, as their directions tell: an
// outline, followed by the holes that are cut from it.
export const groupContourShapes = (contours: paper.Path[]): number[][] => {
  const bySize = contours
    .map((_, index) => index)
    .sort((a, b) => Math.abs(contours[b].area) - Math.abs(contours[a].area))
  const outlineOf = new Map<number, number>()

  bySize.forEach((index, rank) => {
    // Outlines around this contour that no other hole cut away here.
    const filled = new Set<number>()
    for (const other of bySize.slice(0, rank)) {
      if (!isInside(contours[index], contours[other])) {
        continue
      }
      const outline = outlineOf.get(other)!
      if (outline === other) {
        filled.add(other)
      } else {
        filled.delete(outline)
      }
    }
    // Of stacked outlines a hole belongs to the one that it was stored after.
    const [outline] = [...filled]
      .filter(
        (other) => contours[other].clockwise !== contours[index].clockwise
      )
      .sort(
        (a, b) =>
          Number(a > index) - Number(b > index) ||
          Math.abs(a - index) - Math.abs(b - index)
      )
    outlineOf.set(index, outline ?? index)
  })

  const shapes = new Map<number, number[]>()
  contours.forEach((_, index) => {
    const outline = outlineOf.get(index)!
    const shape = shapes.get(outline) ?? [outline]
    shapes.set(outline, index === outline ? shape : [...shape, index])
  })
  return [...shapes.values()]
}
