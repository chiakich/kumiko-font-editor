import { useMemo } from 'react'
import { create } from 'zustand'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { doPathsMatch } from '@/lib/masters/repairMasters'
import { withWholeShapes } from '@/lib/pathBooleanOperations'
import { getStroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'

type LayerLocks = Record<string, readonly string[]>

interface ContourLocks {
  // Loading a project can give the same id to another contour.
  loadKey: string
  // By glyph, then by layer.
  glyphs: Record<string, LayerLocks>
}

const readLoadKey = ({
  projectId,
  projectLoadCount,
}: {
  projectId: string | null
  projectLoadCount: number
}) => `${projectId}:${projectLoadCount}`

// Never part of the font: a lock only helps the one who is drawing.
export const useContourLocks = create<ContourLocks>(() => ({
  loadKey: '',
  glyphs: {},
}))

const NO_IDS: ReadonlySet<string> = new Set()

const listPresent = (
  { loadKey, glyphs }: ContourLocks,
  nowKey: string,
  glyphId: string | undefined,
  layer: GlyphLayerData | null
): ReadonlySet<string> => {
  const own =
    loadKey === nowKey && glyphId && layer
      ? glyphs[glyphId]?.[layer.id]
      : undefined
  if (!own || !layer) return NO_IDS
  const locked = new Set(own)
  const present = layer.paths.flatMap(({ id }) => (locked.has(id) ? [id] : []))
  return present.length > 0 ? new Set(present) : NO_IDS
}

export const getLockedPathIds = (glyph: GlyphData | null | undefined) =>
  listPresent(
    useContourLocks.getState(),
    readLoadKey(useStore.getState()),
    glyph?.id,
    getGlyphLayer(glyph ?? undefined, null)
  )

export const useLockedPathIds = (glyph: GlyphData | null | undefined) => {
  const loadKey = useStore(readLoadKey)
  const locks = useContourLocks()
  const glyphId = glyph?.id
  const layer = getGlyphLayer(glyph ?? undefined, null)
  return useMemo(
    () => listPresent(locks, loadKey, glyphId, layer),
    [glyphId, layer, loadKey, locks]
  )
}

// A stroke has other points in each master, but it is the same stroke.
const isSameDrawing = (layer: GlyphLayerData, other: GlyphLayerData) => {
  if (other.type === 'backup' || layer.paths.length !== other.paths.length) {
    return false
  }
  const isDrawn = (_: PathData, index: number) =>
    !getStroke(layer.paths[index]!) && !getStroke(other.paths[index]!)
  const [own, theirs] = [
    layer.paths.filter(isDrawn),
    other.paths.filter(isDrawn),
  ]
  return (
    haveCompatiblePaths(
      { ...layer, paths: own },
      { ...other, paths: theirs }
    ) && doPathsMatch(own, theirs)
  )
}

// The same contours in the masters that go together with this one.
const listLayerLocks = (
  glyph: GlyphData,
  layer: GlyphLayerData,
  pathIds: ReadonlySet<string>
): LayerLocks => {
  const isLocked = layer.paths.map(({ id }) => pathIds.has(id))
  const pick = (paths: PathData[]) =>
    paths.flatMap(({ id }, index) => (isLocked[index] ? [id] : []))
  return Object.fromEntries(
    Object.values(glyph.layers ?? {})
      .filter(
        (other) =>
          other.id === layer.id ||
          (layer.type !== 'backup' && isSameDrawing(layer, other))
      )
      .map(({ id, paths }) => [id, pick(paths)])
  )
}

const saveLocks = (glyphId: string, layers: LayerLocks) => {
  const loadKey = readLoadKey(useStore.getState())
  const { loadKey: oldKey, glyphs } = useContourLocks.getState()
  useContourLocks.setState({
    loadKey,
    glyphs: { ...(oldKey === loadKey ? glyphs : {}), [glyphId]: layers },
  })
}

export const setLockedPathIds = (
  glyph: GlyphData,
  pathIds: ReadonlySet<string>
) => {
  const layer = getGlyphLayer(glyph, null)
  if (!layer) return
  const { loadKey, glyphs } = useContourLocks.getState()
  const before =
    loadKey === readLoadKey(useStore.getState()) ? glyphs[glyph.id] : undefined
  // Another master that is drawn otherwise keeps its own.
  saveLocks(glyph.id, { ...before, ...listLayerLocks(glyph, layer, pathIds) })
}

export const unlockAll = (glyphId: string) => saveLocks(glyphId, {})

// An outline and its holes are one shape to whoever draws it.
export const listTouchedShapes = (
  paths: PathData[],
  pathIds: readonly string[]
): ReadonlySet<string> =>
  pathIds.length > 0 ? withWholeShapes(paths, [...pathIds]) : NO_IDS

export const listSelectedPathIds = ({
  selectedNodeIds,
  selectedSegment,
}: {
  selectedNodeIds: string[]
  selectedSegment: { pathId: string } | null
}) => [
  ...new Set([
    ...selectedNodeIds.map((key) => key.split(':')[0]!),
    ...(selectedSegment ? [selectedSegment.pathId] : []),
  ]),
]
