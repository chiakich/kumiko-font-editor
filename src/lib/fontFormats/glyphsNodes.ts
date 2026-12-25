import type { GlyphSourceData, PathNode, PathSegmentType } from '@/domain'
import { getNodeSegmentType, getNodeType } from '@/domain/glyphGeometry'

// What a node of a Glyphs file has that Kumiko does not know, kept to be
// written back.
export interface GlyphsNodeSource {
  fields?: { nodeTupleExtra?: unknown[]; nodeExtraTokens?: string[] }
  // Where it was, if between units: other places are rounded when saved.
  place?: [number, number]
  // What follows the type in Glyphs 4: `t` tangent, `R` right, `X` locked, …
  flags?: string
  // The letter of a kind of curve that is shown as a line here.
  curve?: string
  // Which node of its layer it was. Corners and caps are found by it.
  key?: string
}

const SEGMENT_TYPES: Record<string, PathSegmentType | undefined> = {
  l: 'line',
  c: 'cubic',
  q: 'quadratic',
}

export const readNodeSource = (
  node: Pick<PathNode, 'sourceData'>
): GlyphsNodeSource =>
  (node.sourceData?.glyphs as GlyphsNodeSource | undefined) ?? {}

export const withNodeSource = <T extends Pick<PathNode, 'sourceData'>>(
  node: T,
  source: GlyphsNodeSource
): T => ({
  ...node,
  sourceData: {
    ...node.sourceData,
    glyphs: { ...readNodeSource(node), ...source },
  } as GlyphSourceData,
})

// `l`, `cs`, `o` in Glyphs 3 and also `lR`, `ctX`, `h` in Glyphs 4.
const splitCode = (code: string) => {
  const isWord = code.length > 4
  const connection = isWord ? '' : (code.slice(1).match(/^[st]/)?.[0] ?? '')
  return {
    type: code.charAt(0).toLowerCase() || 'l',
    isSmooth: connection !== '',
    flags: isWord ? '' : code.slice(connection === 's' ? 2 : 1),
  }
}

const isBetweenUnits = (x: number, y: number) =>
  !Number.isInteger(x) || !Number.isInteger(y)

const toNumber = (value: unknown) => {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

export const parseG3Node = (raw: unknown, index: number): PathNode | null => {
  if (!Array.isArray(raw) || raw.length < 3) return null
  const [x, y] = [toNumber(raw[0]), toNumber(raw[1])]
  const { type, isSmooth, flags } = splitCode(String(raw[2]))
  const isHandle = type === 'o'
  const segmentType = SEGMENT_TYPES[type]
  const source: GlyphsNodeSource = {
    ...(raw.length > 3 && { fields: { nodeTupleExtra: raw.slice(3) } }),
    ...(isBetweenUnits(x, y) && { place: [x, y] }),
    ...(flags && { flags }),
    ...(!isHandle && !segmentType && { curve: type }),
  }
  const node: PathNode = isHandle
    ? { id: `n${index}`, x, y, kind: 'offcurve' }
    : {
        id: `n${index}`,
        x,
        y,
        kind: 'oncurve',
        segmentType: segmentType ?? 'line',
        smooth: isSmooth,
      }
  return Object.keys(source).length > 0 ? withNodeSource(node, source) : node
}

export const placeNode = (node: PathNode): [number, number] => {
  const { place } = readNodeSource(node)
  return place && place[0] === node.x && place[1] === node.y
    ? place
    : [Math.round(node.x), Math.round(node.y)]
}

const describeType = (node: PathNode) => {
  const { flags = '', curve } = readNodeSource(node)
  if (node.kind === 'offcurve') return `o${flags}`
  const segmentType = getNodeSegmentType(node)
  const type =
    segmentType === 'line'
      ? (curve ?? 'l')
      : segmentType === 'quadratic'
        ? 'q'
        : 'c'
  if (getNodeType(node) !== 'smooth') return type + flags.replace(/^t/, '')
  return type + (flags.startsWith('t') ? flags : `s${flags}`)
}

export const serializeG3Node = (node: PathNode): unknown[] => [
  ...placeNode(node),
  describeType(node),
  ...(readNodeSource(node).fields?.nodeTupleExtra ?? []),
]
