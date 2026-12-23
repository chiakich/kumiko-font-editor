import type { PathData, PathNode } from '@/domain'
import { addImpliedPoints } from '@/domain/impliedPoints'
import { isOnCurveNode } from '@/domain/glyphGeometry'
import { groupContourShapes } from '@/lib/contourShapes'
import { getPaper } from '@/lib/paperRuntime'

export type PathBooleanOperation = 'union' | 'subtract' | 'intersect' | 'divide'

const isOnCurve = (node: PathNode) => isOnCurveNode(node)

const generateId = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 10)}`

const isZeroHandle = (point: paper.Point) =>
  Math.abs(point.x) < 0.0001 && Math.abs(point.y) < 0.0001

const absoluteHandle = (point: paper.Point, handle: paper.Point) => ({
  x: Math.round(point.x + handle.x),
  y: Math.round(point.y + handle.y),
  kind: 'offcurve' as const,
  id: generateId('node'),
})

export const buildBooleanOperationPaths = (
  paths: PathData[],
  operation: PathBooleanOperation
): PathData[] => {
  const closedPaths = paths.filter(
    (path) => path.closed && path.nodes.length > 2
  )
  if (closedPaths.length < 2) {
    return []
  }

  const scope = new (getPaper().PaperScope)()
  scope.setup(new scope.Size(1, 1))

  const paperPaths = closedPaths.flatMap((path) => {
    const paperPath = pathToPaperPath(scope, path)
    return paperPath ? [paperPath] : []
  })
  if (paperPaths.length < 2) {
    scope.project.remove()
    return []
  }

  const toItem = (children: paper.Path[]) =>
    children.length === 1
      ? children[0]
      : new scope.CompoundPath({ children, insert: false })
  const drawn = toItem(paperPaths.map((path) => path.clone({ insert: false })))
  const isPositive = getTotalArea(paperPaths) >= 0
  const shapes = groupContourShapes(paperPaths).map((indexes) =>
    toItem(indexes.map((index) => paperPaths[index]))
  )

  let result: paper.PathItem | null = null
  if (operation === 'union') {
    result = uniteDrawn(scope, drawn, shapes)
  } else if (shapes.length > 1) {
    result = shapes
      .slice(1)
      .reduce<paper.PathItem>(
        (first, next) => applyPaperOperation(first, next, operation),
        shapes[0]
      )
  }
  if (!result) {
    scope.project.remove()
    return []
  }

  const resultItems = collectPaperPaths(result)
  // paper.js picks a direction itself, but outlines have to run as in the font.
  if (getTotalArea(resultItems) >= 0 !== isPositive) {
    resultItems.forEach((path) => path.reverse())
  }
  const resultPaths = resultItems.flatMap((pathItem, index) => {
    const pathData = paperPathToPathData(pathItem, `path_${operation}_${index}`)
    return pathData ? [pathData] : []
  })
  scope.project.remove()
  return resultPaths
}

const getTotalArea = (paths: paper.Path[]) =>
  paths.reduce((sum, { area }) => sum + area, 0)

const SAMPLES_PER_SIDE = 31

const drawsTheSame = (
  scope: paper.PaperScope,
  before: paper.PathItem,
  after: paper.PathItem
) => {
  const { x, y, width, height } = before.bounds
  for (let index = 0; index < SAMPLES_PER_SIDE ** 2; index += 1) {
    // Uneven fractions keep the samples off nodes and straight edges.
    const point = new scope.Point(
      x + (width * ((index % SAMPLES_PER_SIDE) + 0.5137)) / SAMPLES_PER_SIDE,
      y +
        (height * (Math.floor(index / SAMPLES_PER_SIDE) + 0.4871)) /
          SAMPLES_PER_SIDE
    )
    if (before.contains(point) !== after.contains(point)) {
      return false
    }
  }
  return true
}

// Shape by shape is the safest where edges coincide, but only everything at
// once is right for contours that run against each other. Each can fail.
const uniteDrawn = (
  scope: paper.PaperScope,
  drawn: paper.PathItem,
  shapes: paper.PathItem[]
) => {
  const options = { insert: false }
  const uniteShapes = (items: paper.PathItem[]) =>
    items.reduce(
      (united, item) => united.unite(item, options),
      items[0].unite(items[0], options)
    )
  const attempts = [
    () => uniteShapes(shapes),
    () => drawn.unite(drawn, options),
    () => uniteShapes([...shapes].reverse()),
  ]
  for (const attempt of attempts) {
    const united = attempt()
    if (drawsTheSame(scope, drawn, united)) {
      // Not always done when everything is united at once.
      ;(united as unknown as { reorient: (nonZero: boolean) => void }).reorient(
        false
      )
      return united
    }
  }
  return null
}

const applyPaperOperation = (
  source: paper.PathItem,
  target: paper.PathItem,
  operation: Exclude<PathBooleanOperation, 'union'>
) => {
  const options = { insert: false, trace: true }
  if (operation === 'subtract') return source.subtract(target, options)
  if (operation === 'intersect') return source.intersect(target, options)
  return source.divide(target, options)
}

export const pathToPaperPath = (scope: paper.PaperScope, path: PathData) => {
  const nodes = rotateToFirstOnCurve(addImpliedPoints(path).nodes)
  const onCurveIndices = nodes
    .map((node, index) => (isOnCurve(node) ? index : -1))
    .filter((index) => index >= 0)
  if (onCurveIndices.length < 2) {
    return null
  }

  const paperPath = new scope.Path({ insert: false })
  const firstNode = nodes[onCurveIndices[0]]
  paperPath.moveTo(new scope.Point(firstNode.x, firstNode.y))

  for (
    let segmentIndex = 0;
    segmentIndex < onCurveIndices.length;
    segmentIndex += 1
  ) {
    const startIndex = onCurveIndices[segmentIndex]
    const nextOnCurveIndex = onCurveIndices[segmentIndex + 1]
    if (nextOnCurveIndex === undefined && !path.closed) {
      break
    }

    const endIndex = nextOnCurveIndex ?? onCurveIndices[0] + nodes.length
    const endNode = nodes[endIndex % nodes.length]
    const handles: PathNode[] = []
    for (let index = startIndex + 1; index < endIndex; index += 1) {
      const node = nodes[index % nodes.length]
      if (!isOnCurve(node)) {
        handles.push(node)
      }
    }

    if (handles.length >= 2) {
      paperPath.cubicCurveTo(
        new scope.Point(handles[0].x, handles[0].y),
        new scope.Point(
          handles[handles.length - 1].x,
          handles[handles.length - 1].y
        ),
        new scope.Point(endNode.x, endNode.y)
      )
    } else if (handles.length === 1) {
      paperPath.quadraticCurveTo(
        new scope.Point(handles[0].x, handles[0].y),
        new scope.Point(endNode.x, endNode.y)
      )
    } else {
      paperPath.lineTo(new scope.Point(endNode.x, endNode.y))
    }
  }

  paperPath.closed = path.closed
  return paperPath
}

// Adds the contours that form whole shapes with the given ones.
export const withWholeShapes = (paths: PathData[], pathIds: string[]) => {
  const scope = new (getPaper().PaperScope)()
  scope.setup(new scope.Size(1, 1))
  const contours = paths.flatMap((path) => {
    const item = path.closed ? pathToPaperPath(scope, path) : null
    return item ? [{ id: path.id, item }] : []
  })
  const selected = new Set(pathIds)
  for (const indexes of groupContourShapes(contours.map(({ item }) => item))) {
    const ids = indexes.map((index) => contours[index].id)
    if (ids.some((id) => selected.has(id))) {
      ids.forEach((id) => selected.add(id))
    }
  }
  scope.project.remove()
  return selected
}

const rotateToFirstOnCurve = (nodes: PathNode[]) => {
  const firstOnCurveIndex = nodes.findIndex(isOnCurve)
  if (firstOnCurveIndex <= 0) {
    return nodes
  }
  return [
    ...nodes.slice(firstOnCurveIndex),
    ...nodes.slice(0, firstOnCurveIndex),
  ]
}

export const collectPaperPaths = (item: paper.Item): paper.Path[] => {
  if (item instanceof getPaper().Path) {
    return item.segments.length > 1 ? [item] : []
  }

  return item.children?.flatMap((child) => collectPaperPaths(child)) ?? []
}

export const paperPathToPathData = (
  path: paper.Path,
  idSeed: string
): PathData | null => {
  if (path.segments.length < 2 || Math.abs(path.area) < 0.01) {
    return null
  }

  const nodes: PathNode[] = []
  const segmentCount = path.segments.length
  const curveCount = path.closed ? segmentCount : segmentCount - 1

  for (let index = 0; index < segmentCount; index += 1) {
    const segment = path.segments[index]
    const previousSegment =
      index === 0 ? path.segments[segmentCount - 1] : path.segments[index - 1]
    const hasIncomingCurve =
      (path.closed || index > 0) &&
      previousSegment &&
      (!isZeroHandle(previousSegment.handleOut) ||
        !isZeroHandle(segment.handleIn))
    const hasHandleIn = !isZeroHandle(segment.handleIn)
    const hasHandleOut = !isZeroHandle(segment.handleOut)
    nodes.push({
      id: generateId('node'),
      x: Math.round(segment.point.x),
      y: Math.round(segment.point.y),
      kind: 'oncurve',
      segmentType: hasIncomingCurve ? 'cubic' : 'line',
      smooth: hasHandleIn || hasHandleOut,
    })

    if (index >= curveCount) {
      continue
    }

    const nextSegment = path.segments[(index + 1) % segmentCount]
    if (!isZeroHandle(segment.handleOut)) {
      nodes.push(absoluteHandle(segment.point, segment.handleOut))
    }
    if (!isZeroHandle(nextSegment.handleIn)) {
      nodes.push(absoluteHandle(nextSegment.point, nextSegment.handleIn))
    }
  }

  return {
    id: `${idSeed}_${generateId('path')}`,
    closed: path.closed,
    nodes,
  }
}
