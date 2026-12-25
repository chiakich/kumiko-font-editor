import type { GlyphComponentRef, PathData } from '@/domain'
import type { HintNodes } from '@/lib/fontFormats/glyphsHints'
import type { Kept } from '@/lib/fontFormats/glyphsKept'

type Raw = Record<string, unknown>

// The order of the shapes of a layer, as Kumiko holds contours and components
// apart: ids, and as they are the shapes that are neither, like a group.
export type ShapeOrder = (string | Raw)[]

// What Kumiko keeps of a layer of a Glyphs file beside its content.
export interface GlyphsLayerSource {
  fields?: Raw
  shapeOrder?: ShapeOrder
  hintNodes?: HintNodes
  kept?: Kept
}

export interface WrittenShape {
  raw: Raw
  path?: PathData
}

// All contours before all components is how a layer is written anyway.
export const isUsualOrder = (
  order: ShapeOrder,
  paths: readonly PathData[]
): boolean => {
  const pathIds = new Set(paths.map(({ id }) => id))
  return order.every(
    (item, index) =>
      typeof item === 'string' && pathIds.has(item) === index < paths.length
  )
}

// Everything new directly after what it follows now.
const groupByKnown = <T extends { id: string }>(
  items: readonly T[],
  known: Set<unknown>
) => {
  const groups: T[][] = []
  let isLeading = true
  for (const item of items) {
    if (groups.length === 0 || (known.has(item.id) && !isLeading)) {
      groups.push([item])
    } else {
      groups[groups.length - 1].push(item)
    }
    if (known.has(item.id)) isLeading = false
  }
  return groups
}

export const orderShapes = (
  order: ShapeOrder | undefined,
  paths: readonly PathData[],
  components: readonly GlyphComponentRef[],
  writePath: (path: PathData) => Raw,
  writeComponent: (component: GlyphComponentRef) => Raw
): WrittenShape[] => {
  const known = new Set<unknown>(order)
  const pathIds = new Set(paths.map(({ id }) => id))
  const componentIds = new Set(components.map(({ id }) => id))
  const pathGroups = groupByKnown(paths, known)
  const componentGroups = groupByKnown(components, known)
  const showPath = (path: PathData) => ({ raw: writePath(path), path })
  const showComponent = (component: GlyphComponentRef) => ({
    raw: writeComponent(component),
  })
  const shapes: WrittenShape[] = []
  for (const item of order ?? []) {
    if (typeof item !== 'string') shapes.push({ raw: item })
    else if (pathIds.has(item)) {
      shapes.push(...(pathGroups.shift() ?? []).map(showPath))
    } else if (componentIds.has(item)) {
      shapes.push(...(componentGroups.shift() ?? []).map(showComponent))
    }
  }
  return [
    ...shapes,
    ...pathGroups.flat().map(showPath),
    ...componentGroups.flat().map(showComponent),
  ]
}
