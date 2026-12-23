import type { GlyphData, PathData, PathNode, PathSegmentType } from '@/domain'
import { addImpliedPoints } from '@/domain/impliedPoints'
import { activeLayer } from '@/domain'
import {
  readStrokesAttribute,
  writeStrokesAttribute,
} from '@/features/editor/canvas/utils/clipboardStrokes'
import { drawStroke, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { getArea, getStroke, type Stroke } from '@/lib/strokes/stroke'
import { mapLine } from '@/lib/strokes/strokeLine'

type LegacyNodeType = 'corner' | 'smooth' | 'offcurve' | 'qcurve'

interface ClipboardNode {
  x: number
  y: number
  kind?: PathNode['kind']
  segmentType?: PathSegmentType
  smooth?: boolean
  type?: LegacyNodeType
}

export interface ClipboardPathPayload {
  type: 'kumiko-paths'
  paths: Array<{
    closed: boolean
    nodes: ClipboardNode[]
    stroke?: Stroke
  }>
}

const CLIPBOARD_PREFIX = 'KUMIKO_PATHS:'

const generateId = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 10)}`

export function serializeClipboardPaths(payload: ClipboardPathPayload) {
  return `${CLIPBOARD_PREFIX}${JSON.stringify(payload)}`
}

export function serializeClipboardPathsAsSvg(payload: ClipboardPathPayload) {
  const bounds = getBounds(payload.paths)
  if (!bounds) {
    return null
  }

  const contentWidth = bounds.xMax - bounds.xMin
  const contentHeight = bounds.yMax - bounds.yMin
  const viewBoxWidth = Math.max(1, contentWidth)
  const viewBoxHeight = Math.max(1, contentHeight)
  const pathData = payload.paths
    .map((path) => serializePathAsSvgPathData(path, bounds))
    .filter(Boolean)
    .join(' ')
  if (!pathData) {
    return null
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${formatSvgNumber(viewBoxWidth)} ${formatSvgNumber(viewBoxHeight)}"${writeStrokesAttribute(payload.paths, pathData)}>`,
    `<path d="${pathData}" fill="black"/>`,
    '</svg>',
  ].join('')
}

export function parseClipboardPathsText(
  text: string
): ClipboardPathPayload | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }

  if (trimmed.startsWith(CLIPBOARD_PREFIX)) {
    try {
      const parsed = JSON.parse(
        trimmed.slice(CLIPBOARD_PREFIX.length)
      ) as ClipboardPathPayload
      if (parsed?.type === 'kumiko-paths' && Array.isArray(parsed.paths)) {
        return parsed
      }
    } catch {
      return null
    }
  }

  const svgPaths = parseSvgLikePaths(trimmed)
  if (svgPaths.length > 0) {
    return {
      type: 'kumiko-paths',
      paths: svgPaths,
    }
  }

  return null
}

export function materializeClipboardPaths(
  payload: ClipboardPathPayload,
  offset = { x: 20, y: -20 },
  kind: OutlineKind = 'cubic'
): PathData[] {
  return payload.paths.map((path) => {
    const pasted = {
      id: generateId('path'),
      closed: path.closed,
      nodes: path.nodes.map((node) => materializeNode(node, offset)),
    }
    const stroke = path.stroke && {
      ...path.stroke,
      line: mapLine(path.stroke.line, ({ x, y }) => ({
        x: x + offset.x,
        y: y + offset.y,
      })),
      isClockwise: getArea(pasted.nodes) < 0,
    }
    return (stroke && drawStroke(pasted, stroke, kind)) ?? pasted
  })
}

const materializeNode = (
  node: ClipboardNode,
  offset: { x: number; y: number }
): PathNode => {
  const base = {
    id: generateId('node'),
    x: Math.round(node.x + offset.x),
    y: Math.round(node.y + offset.y),
  }
  if (
    node.kind === 'offcurve' ||
    node.type === 'offcurve' ||
    node.type === 'qcurve'
  ) {
    return { ...base, kind: 'offcurve' }
  }
  return {
    ...base,
    kind: 'oncurve',
    segmentType: node.segmentType ?? 'line',
    smooth: node.smooth ?? node.type === 'smooth',
  }
}

export function buildClipboardPayloadFromSelection(
  glyph: GlyphData,
  selectedNodeIds: string[],
  selectedSegment?: {
    pathId: string
    startNodeId: string
    endNodeId: string
  } | null
): ClipboardPathPayload | null {
  const paths: ClipboardPathPayload['paths'] = []

  if (selectedSegment) {
    const path = activeLayer(glyph).paths.find(
      (candidate) => candidate.id === selectedSegment.pathId
    )
    if (path) {
      const startIndex = path.nodes.findIndex(
        (node) => node.id === selectedSegment.startNodeId
      )
      const endIndex = path.nodes.findIndex(
        (node) => node.id === selectedSegment.endNodeId
      )
      if (startIndex >= 0 && endIndex >= startIndex) {
        paths.push({
          closed: false,
          nodes: path.nodes
            .slice(startIndex, endIndex + 1)
            .map(toClipboardNode),
        })
      }
    }
  }

  const selectedByPath = new Map<string, number[]>()
  for (const selectedNodeId of selectedNodeIds) {
    const [pathId, nodeId] = selectedNodeId.split(':')
    const path = activeLayer(glyph).paths.find(
      (candidate) => candidate.id === pathId
    )
    const nodeIndex = path?.nodes.findIndex((node) => node.id === nodeId) ?? -1
    if (!pathId || nodeIndex < 0) {
      continue
    }
    const indices = selectedByPath.get(pathId) ?? []
    indices.push(nodeIndex)
    selectedByPath.set(pathId, indices)
  }

  for (const [pathId, indices] of selectedByPath) {
    const path = activeLayer(glyph).paths.find(
      (candidate) => candidate.id === pathId
    )
    if (!path || indices.length === 0) {
      continue
    }

    const uniqueIndices = [...new Set(indices)].sort((a, b) => a - b)
    if (uniqueIndices.length === path.nodes.length) {
      paths.push({
        closed: path.closed,
        nodes: path.nodes.map(toClipboardNode),
        stroke: getStroke(path) ?? undefined,
      })
      continue
    }

    const ranges = buildContiguousRanges(uniqueIndices)
    for (const [startIndex, endIndex] of ranges) {
      const slice = path.nodes.slice(startIndex, endIndex + 1)
      if (slice.length < 2) {
        continue
      }
      paths.push({
        closed: false,
        nodes: slice.map(toClipboardNode),
      })
    }
  }

  if (!paths.length) {
    return null
  }

  return {
    type: 'kumiko-paths',
    paths: normalizePayloadBounds(paths),
  }
}

function toClipboardNode(node: PathNode) {
  if (node.kind === 'offcurve') {
    return {
      x: node.x,
      y: node.y,
      kind: node.kind,
    }
  }

  return {
    x: node.x,
    y: node.y,
    kind: node.kind,
    segmentType: node.segmentType,
    smooth: node.smooth,
  }
}

function buildContiguousRanges(indices: number[]) {
  const ranges: Array<[number, number]> = []
  let rangeStart = indices[0]
  let previous = indices[0]

  for (let i = 1; i < indices.length; i += 1) {
    const current = indices[i]
    if (current === previous + 1) {
      previous = current
      continue
    }
    ranges.push([rangeStart, previous])
    rangeStart = current
    previous = current
  }

  ranges.push([rangeStart, previous])
  return ranges
}

function normalizePayloadBounds(paths: ClipboardPathPayload['paths']) {
  const bounds = getBounds(paths)
  if (!bounds) {
    return paths
  }

  return paths.map((path) => ({
    ...path,
    nodes: path.nodes.map((node) => ({
      ...node,
      x: node.x - bounds.xMin,
      y: node.y - bounds.yMin,
    })),
    stroke: path.stroke && {
      ...path.stroke,
      line: mapLine(path.stroke.line, ({ x, y }) => ({
        x: x - bounds.xMin,
        y: y - bounds.yMin,
      })),
    },
  }))
}

function getBounds(paths: ClipboardPathPayload['paths']) {
  let xMin = Infinity
  let yMin = Infinity
  let xMax = -Infinity
  let yMax = -Infinity

  for (const path of paths) {
    for (const node of path.nodes) {
      xMin = Math.min(xMin, node.x)
      yMin = Math.min(yMin, node.y)
      xMax = Math.max(xMax, node.x)
      yMax = Math.max(yMax, node.y)
    }
  }

  if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) {
    return null
  }

  return { xMin, yMin, xMax, yMax }
}

function serializePathAsSvgPathData(
  path: ClipboardPathPayload['paths'][number],
  bounds: { xMin: number; yMin: number; xMax: number; yMax: number }
) {
  const { nodes } = addImpliedPoints({
    id: '',
    closed: path.closed,
    nodes: path.nodes.map((node, index): PathNode => {
      const place = { id: String(index), x: node.x, y: node.y }
      return isOffCurveNode(node)
        ? { ...place, kind: 'offcurve' }
        : { ...place, kind: 'oncurve', segmentType: node.segmentType }
    }),
  })
  const firstOnCurveIndex = nodes.findIndex((node) => !isOffCurveNode(node))
  if (firstOnCurveIndex < 0) {
    return ''
  }

  const orderedNodes = [
    ...nodes.slice(firstOnCurveIndex),
    ...nodes.slice(0, firstOnCurveIndex),
  ]
  const first = orderedNodes[0]
  const commands = [`M ${formatSvgPoint(first, bounds)}`]
  let pendingOffCurves: ClipboardNode[] = []

  for (const node of orderedNodes.slice(1)) {
    if (isOffCurveNode(node)) {
      pendingOffCurves.push(node)
      continue
    }

    commands.push(serializeSegmentCommand(pendingOffCurves, node, bounds))
    pendingOffCurves = []
  }

  if (path.closed) {
    if (pendingOffCurves.length > 0) {
      commands.push(serializeSegmentCommand(pendingOffCurves, first, bounds))
    }
    commands.push('Z')
  }

  return commands.join(' ')
}

function serializeSegmentCommand(
  offCurves: ClipboardNode[],
  endNode: ClipboardNode,
  bounds: { xMin: number; yMin: number; xMax: number; yMax: number }
) {
  if (offCurves.length >= 2 || endNode.segmentType === 'cubic') {
    const [firstHandle, secondHandle] = offCurves
    if (firstHandle && secondHandle) {
      return [
        'C',
        formatSvgPoint(firstHandle, bounds),
        formatSvgPoint(secondHandle, bounds),
        formatSvgPoint(endNode, bounds),
      ].join(' ')
    }
  }

  if (offCurves.length >= 1 || endNode.segmentType === 'quadratic') {
    const [handle] = offCurves
    if (handle) {
      return [
        'Q',
        formatSvgPoint(handle, bounds),
        formatSvgPoint(endNode, bounds),
      ].join(' ')
    }
  }

  return `L ${formatSvgPoint(endNode, bounds)}`
}

function formatSvgPoint(
  node: ClipboardNode,
  bounds: { xMin: number; yMin: number; xMax: number; yMax: number }
) {
  return `${formatSvgNumber(node.x - bounds.xMin)} ${formatSvgNumber(
    getSvgY(node.y, bounds)
  )}`
}

function getSvgY(y: number, bounds: { yMin: number; yMax: number }) {
  const contentHeight = bounds.yMax - bounds.yMin
  if (contentHeight <= 0) {
    return 0
  }
  return contentHeight - (y - bounds.yMin)
}

function formatSvgNumber(value: number) {
  if (!Number.isFinite(value)) {
    return '0'
  }

  const rounded = Math.round(value * 1000) / 1000
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

function isOffCurveNode(node: ClipboardNode) {
  return (
    node.kind === 'offcurve' ||
    node.type === 'offcurve' ||
    node.type === 'qcurve'
  )
}

function parseSvgLikePaths(text: string): ClipboardPathPayload['paths'] {
  const pathEntries = extractPathStrings(text)
  return pathEntries.flatMap((entry) => {
    const strokes = readStrokesAttribute(text, entry.pathData)
    const paths = parseSvgPathData(entry.pathData).map((path, index) => ({
      ...path,
      stroke: strokes.get(index),
    }))
    return entry.viewBoxHeight
      ? flipSvgPathsY(paths, entry.viewBoxHeight)
      : paths
  })
}

function extractPathStrings(text: string) {
  const viewBoxMatch = text.match(/<svg\b[^>]*\sviewBox=(["'])(.*?)\1/i)
  const viewBoxHeight = parseViewBoxHeight(viewBoxMatch?.[2])
  const pathMatches = [...text.matchAll(/<path\b[^>]*\sd=(["'])(.*?)\1/gi)]
  if (pathMatches.length > 0) {
    return pathMatches
      .map((match) => match[2])
      .filter(Boolean)
      .map((pathData) => ({ pathData, viewBoxHeight }))
  }

  if (/[mMlLhHvVcCsSqQtTzZ]/.test(text)) {
    return [{ pathData: text, viewBoxHeight }]
  }

  return []
}

function parseViewBoxHeight(viewBox: string | undefined) {
  if (!viewBox) {
    return null
  }

  const parts = viewBox
    .trim()
    .split(/[\s,]+/)
    .map((value) => Number(value))

  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    return null
  }

  return parts[1] + parts[3]
}

function parseSvgPathData(pathData: string): ClipboardPathPayload['paths'] {
  const tokens = [
    ...pathData.matchAll(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g),
  ].map((match) => match[0])
  const contours: ClipboardPathPayload['paths'] = []
  let index = 0
  let command = ''
  let currentX = 0
  let currentY = 0
  let startX = 0
  let startY = 0
  let lastCubicControlX: number | null = null
  let lastCubicControlY: number | null = null
  let lastQuadControlX: number | null = null
  let lastQuadControlY: number | null = null
  let currentContour: ClipboardPathPayload['paths'][number] | null = null

  const readNumber = () => Number(tokens[index++])
  const ensureContour = () => {
    if (!currentContour) {
      currentContour = { closed: false, nodes: [] }
      contours.push(currentContour)
    }
  }
  const onCurve = (
    x: number,
    y: number,
    segmentType: PathSegmentType = 'line',
    smooth = false
  ): ClipboardNode => ({
    x,
    y,
    kind: 'oncurve',
    segmentType,
    smooth,
  })
  const offCurve = (x: number, y: number): ClipboardNode => ({
    x,
    y,
    kind: 'offcurve',
  })

  while (index < tokens.length) {
    const token = tokens[index]
    if (/^[a-zA-Z]$/.test(token)) {
      command = token
      index += 1
    }

    if (!command) {
      break
    }

    const relative = command === command.toLowerCase()
    const normalized = command.toUpperCase()

    if (normalized === 'M') {
      const x = readNumber()
      const y = readNumber()
      currentX = relative ? currentX + x : x
      currentY = relative ? currentY + y : y
      startX = currentX
      startY = currentY
      currentContour = {
        closed: false,
        nodes: [onCurve(currentX, currentY)],
      }
      contours.push(currentContour)
      command = relative ? 'l' : 'L'
      lastCubicControlX = null
      lastCubicControlY = null
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    ensureContour()

    if (normalized === 'L') {
      const x = readNumber()
      const y = readNumber()
      currentX = relative ? currentX + x : x
      currentY = relative ? currentY + y : y
      currentContour!.nodes.push(onCurve(currentX, currentY))
      lastCubicControlX = null
      lastCubicControlY = null
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    if (normalized === 'H') {
      const x = readNumber()
      currentX = relative ? currentX + x : x
      currentContour!.nodes.push(onCurve(currentX, currentY))
      lastCubicControlX = null
      lastCubicControlY = null
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    if (normalized === 'V') {
      const y = readNumber()
      currentY = relative ? currentY + y : y
      currentContour!.nodes.push(onCurve(currentX, currentY))
      lastCubicControlX = null
      lastCubicControlY = null
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    if (normalized === 'C') {
      const x1 = readNumber()
      const y1 = readNumber()
      const x2 = readNumber()
      const y2 = readNumber()
      const x = readNumber()
      const y = readNumber()
      const handle1X = relative ? currentX + x1 : x1
      const handle1Y = relative ? currentY + y1 : y1
      const handle2X = relative ? currentX + x2 : x2
      const handle2Y = relative ? currentY + y2 : y2
      currentX = relative ? currentX + x : x
      currentY = relative ? currentY + y : y
      currentContour!.nodes.push(
        offCurve(handle1X, handle1Y),
        offCurve(handle2X, handle2Y),
        onCurve(currentX, currentY, 'cubic', true)
      )
      lastCubicControlX = handle2X
      lastCubicControlY = handle2Y
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    if (normalized === 'S') {
      const x2 = readNumber()
      const y2 = readNumber()
      const x = readNumber()
      const y = readNumber()
      const handle1X =
        lastCubicControlX === null ? currentX : currentX * 2 - lastCubicControlX
      const handle1Y =
        lastCubicControlY === null ? currentY : currentY * 2 - lastCubicControlY
      const handle2X = relative ? currentX + x2 : x2
      const handle2Y = relative ? currentY + y2 : y2
      currentX = relative ? currentX + x : x
      currentY = relative ? currentY + y : y
      currentContour!.nodes.push(
        offCurve(handle1X, handle1Y),
        offCurve(handle2X, handle2Y),
        onCurve(currentX, currentY, 'cubic', true)
      )
      lastCubicControlX = handle2X
      lastCubicControlY = handle2Y
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    if (normalized === 'Q') {
      const x1 = readNumber()
      const y1 = readNumber()
      const x = readNumber()
      const y = readNumber()
      const handleX = relative ? currentX + x1 : x1
      const handleY = relative ? currentY + y1 : y1
      currentX = relative ? currentX + x : x
      currentY = relative ? currentY + y : y
      currentContour!.nodes.push(
        offCurve(handleX, handleY),
        onCurve(currentX, currentY, 'quadratic', true)
      )
      lastQuadControlX = handleX
      lastQuadControlY = handleY
      lastCubicControlX = null
      lastCubicControlY = null
      continue
    }

    if (normalized === 'T') {
      const x = readNumber()
      const y = readNumber()
      const handleX: number =
        lastQuadControlX === null ? currentX : currentX * 2 - lastQuadControlX
      const handleY: number =
        lastQuadControlY === null ? currentY : currentY * 2 - lastQuadControlY
      currentX = relative ? currentX + x : x
      currentY = relative ? currentY + y : y
      currentContour!.nodes.push(
        offCurve(handleX, handleY),
        onCurve(currentX, currentY, 'quadratic', true)
      )
      lastQuadControlX = handleX
      lastQuadControlY = handleY
      lastCubicControlX = null
      lastCubicControlY = null
      continue
    }

    if (normalized === 'Z') {
      currentContour!.closed = true
      currentX = startX
      currentY = startY
      currentContour = null
      command = ''
      lastCubicControlX = null
      lastCubicControlY = null
      lastQuadControlX = null
      lastQuadControlY = null
      continue
    }

    break
  }

  return contours.filter((contour) => contour.nodes.length > 0)
}

function flipSvgPathsY(
  paths: ClipboardPathPayload['paths'],
  viewBoxHeight: number
) {
  return paths.map((path) => ({
    ...path,
    nodes: path.nodes.map((node) => ({
      ...node,
      y: viewBoxHeight - node.y,
    })),
  }))
}
