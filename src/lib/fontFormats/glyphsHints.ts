import type { GlyphHint, GlyphLayerContent, PathData, PathNode } from '@/domain'
import { readNodeSource, withNodeSource } from '@/lib/fontFormats/glyphsNodes'

// Corners, caps and hints of a Glyphs file point at a node by the number of
// its shape and its own number there. Both change when a layer is edited.
const NODE_FIELDS = ['origin', 'target', 'other1', 'other2'] as const

type Point = [number, number]
export interface HintNodes {
  // Tells the nodes of this layer from those pasted from others.
  layer: string
  // Where the nodes were, for tools that make the outline anew.
  places: Record<string, Point>
}

// `(4,2)`, `(4,2,0)` for a place after a node, `(4,2,5,1)` for a crossing, and
// `"{4, 2}"` in Glyphs 2. Null for `lsb` and the like.
const readIndexPath = (value: unknown): number[] | null => {
  const numbers =
    typeof value === 'string' && /^\{[-\d, ]+\}$/.test(value)
      ? value.slice(1, -1).split(',').map(Number)
      : value
  return Array.isArray(numbers) &&
    numbers.length > 1 &&
    numbers.every((item) => Number.isInteger(item))
    ? numbers
    : null
}

const splitIndexPath = (numbers: number[]) =>
  numbers.length === 4
    ? { nodes: [numbers.slice(0, 2), numbers.slice(2)], rest: [] }
    : { nodes: [numbers.slice(0, 2)], rest: numbers.slice(2) }

const toKey = (layer: string, [shape, node]: number[]) =>
  `${layer}/${shape},${node}`

const listNodes = (hint: GlyphHint) =>
  NODE_FIELDS.flatMap((field) => {
    const numbers = readIndexPath(hint[field])
    return numbers ? splitIndexPath(numbers).nodes : []
  })

// `paths` by the numbers that the file gives them.
export const markHintNodes = (
  hints: readonly GlyphHint[] | undefined,
  paths: ReadonlyMap<number, PathData>,
  layer: string
): { paths: PathData[]; hintNodes?: HintNodes } => {
  const wanted = new Map<number, Set<number>>()
  for (const [shape, node] of (hints ?? []).flatMap(listNodes)) {
    wanted.set(shape, (wanted.get(shape) ?? new Set()).add(node))
  }
  if (wanted.size === 0) return { paths: [...paths.values()] }
  const places: HintNodes['places'] = {}
  const marked = [...paths].map(([shape, path]) => {
    const indices = wanted.get(shape)
    if (!indices) return path
    return {
      ...path,
      nodes: path.nodes.map((node, index) => {
        if (!indices.has(index)) return node
        const key = toKey(layer, [shape, index])
        places[key] = [node.x, node.y]
        return withNodeSource(node, { key })
      }),
    }
  })
  return { paths: marked, hintNodes: { layer, places } }
}

type Finder = (key: string) => [number, number] | undefined

const makeFinder = (
  paths: ReadonlyMap<number, PathData>,
  places: HintNodes['places']
): Finder => {
  const byKey = new Map<string, [number, number]>()
  const byPlace = new Map<string, [number, number]>()
  const placeOf = ({ x, y }: Pick<PathNode, 'x' | 'y'>) => `${x},${y}`
  for (const [shape, path] of paths) {
    path.nodes.forEach((node, index) => {
      const { key } = readNodeSource(node)
      if (key && !byKey.has(key)) byKey.set(key, [shape, index])
      if (node.kind === 'oncurve' && !byPlace.has(placeOf(node))) {
        byPlace.set(placeOf(node), [shape, index])
      }
    })
  }
  return (key) => {
    const place = places[key]
    return (
      byKey.get(key) ??
      (place && byPlace.get(placeOf({ x: place[0], y: place[1] })))
    )
  }
}

// Without those whose node was deleted.
export const listHintsOnNodes = (layer: GlyphLayerContent): GlyphHint[] => {
  const hints = layer.hints ?? []
  if (hints.length === 0) return hints
  const hintNodes = readHintNodes(layer)
  const find = makeFinder(
    new Map(layer.paths.entries()),
    hintNodes?.places ?? {}
  )
  return hints.filter((hint) => {
    const nodes = listNodes(hint)
    return hintNodes && nodes.length > 0
      ? nodes.every((node) => find(toKey(hintNodes.layer, node)))
      : layer.paths.length > 0
  })
}

// What points at a node that was deleted goes with it, as in Glyphs.
export const writeHints = (
  layer: GlyphLayerContent,
  paths: ReadonlyMap<number, PathData>,
  formatVersion: 2 | 3
): GlyphHint[] => {
  const hintNodes = readHintNodes(layer)
  const find = makeFinder(paths, hintNodes?.places ?? {})
  return (layer.hints ?? []).flatMap((hint) => {
    const written: GlyphHint = { ...hint }
    for (const field of NODE_FIELDS) {
      const numbers = readIndexPath(hint[field])
      if (!numbers) continue
      const { nodes, rest } = splitIndexPath(numbers)
      const found = nodes.map((node) => {
        const key = hintNodes && toKey(hintNodes.layer, node)
        // One that never led to a node stays as it is.
        return key && hintNodes.places[key] ? find(key) : node
      })
      if (found.includes(undefined)) return []
      const all = [...found.flatMap((node) => node ?? []), ...rest]
      written[field] = formatVersion === 2 ? `{${all.join(', ')}}` : all
    }
    return [written]
  })
}

export const readHintNodes = (
  layer: Pick<GlyphLayerContent, 'sourceData'>
): HintNodes | undefined =>
  (layer.sourceData?.glyphs as { hintNodes?: HintNodes } | undefined)?.hintNodes
