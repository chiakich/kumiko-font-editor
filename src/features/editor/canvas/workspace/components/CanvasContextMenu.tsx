import { Box, Flex } from '@chakra-ui/react'
import { useCallback, useMemo, type ReactNode } from 'react'
import { getGlyphLayer, isOffCurveNode, type FontData } from '@/domain'
import {
  readBlockSelection,
  spaceBlocks,
} from '@/features/common/transform/utils/contourBlocks'
import { useLockedPathIds } from '@/features/editor/locks/contourLocks'
import type { LockMenuItem } from '@/features/editor/locks/useLockMenu'
import { findSelectedLine } from '@/lib/curves/selectedLine'
import { useStore, type SelectedSegmentState } from '@/store'
import { useTranslation } from 'react-i18next'

interface CanvasContextMenuProps {
  activeEditorGlyphId: string | null
  copySelection: () => Promise<void>
  convertLineSegmentToCurve: (
    glyphId: string,
    pathId: string,
    startNodeId: string,
    endNodeId: string
  ) => void
  cutSelection: () => Promise<void>
  fontData: FontData | null
  lockItems: LockMenuItem[]
  shapeItems: LockMenuItem[]
  partItems: LockMenuItem[]
  pasteSelection: () => Promise<void>
  position: { x: number; y: number }
  reconnectSelectedNodes: (glyphId: string, selectedNodeIds: string[]) => void
  reversePaths: (glyphId: string, pathIds: string[]) => void
  setStartPoint: (glyphId: string, pathId: string, nodeId: string) => void
  selectedNodeIds: string[]
  selectedSegment: SelectedSegmentState | null
  onAddComment: () => void
  onClose: () => void
  onRequestCanvasUpdate: () => void
}

export function CanvasContextMenu({
  activeEditorGlyphId,
  copySelection,
  convertLineSegmentToCurve,
  cutSelection,
  fontData,
  lockItems,
  shapeItems,
  partItems,
  pasteSelection,
  position,
  reconnectSelectedNodes,
  reversePaths,
  setStartPoint,
  selectedNodeIds,
  selectedSegment,
  onAddComment,
  onClose,
  onRequestCanvasUpdate,
}: CanvasContextMenuProps) {
  const { t } = useTranslation()

  const selectedReversiblePathIds = useMemo(
    () =>
      getSelectedReversiblePathIds({
        activeEditorGlyphId,
        fontData,
        selectedNodeIds,
      }),
    [activeEditorGlyphId, fontData, selectedNodeIds]
  )

  const startPointTarget = useMemo(
    () =>
      getSelectedStartPointTarget({
        activeEditorGlyphId,
        fontData,
        selectedNodeIds,
      }),
    [activeEditorGlyphId, fontData, selectedNodeIds]
  )

  const glyph = fontData?.glyphs[activeEditorGlyphId ?? '']
  const lockedPathIds = useLockedPathIds(glyph)
  // Only offered where it would move something.
  const spacings = useMemo(() => {
    const selection = readBlockSelection(
      (glyph && getGlyphLayer(glyph, null)?.paths) ?? [],
      selectedNodeIds,
      lockedPathIds
    )
    return (['y', 'x'] as const).flatMap((axis) => {
      const { updates } = spaceBlocks(selection, axis)
      return updates?.length ? [{ axis, updates }] : []
    })
  }, [glyph, lockedPathIds, selectedNodeIds])

  const handleSetStartPoint = useCallback(() => {
    if (!activeEditorGlyphId || !startPointTarget) {
      onClose()
      return
    }

    setStartPoint(
      activeEditorGlyphId,
      startPointTarget.pathId,
      startPointTarget.nodeId
    )
    onClose()
    onRequestCanvasUpdate()
  }, [
    activeEditorGlyphId,
    onClose,
    onRequestCanvasUpdate,
    setStartPoint,
    startPointTarget,
  ])

  const handleReconnectSelectedNodes = useCallback(() => {
    if (!activeEditorGlyphId || selectedNodeIds.length < 2) {
      onClose()
      return
    }

    reconnectSelectedNodes(activeEditorGlyphId, selectedNodeIds)
    onClose()
    onRequestCanvasUpdate()
  }, [
    activeEditorGlyphId,
    onClose,
    onRequestCanvasUpdate,
    reconnectSelectedNodes,
    selectedNodeIds,
  ])

  const selectedLine =
    selectedSegment ??
    findSelectedLine(
      (glyph && getGlyphLayer(glyph, null)?.paths) ?? [],
      selectedNodeIds
    )
  const handleConvertSelectedSegment = () => {
    if (activeEditorGlyphId && selectedLine?.type === 'line') {
      convertLineSegmentToCurve(
        activeEditorGlyphId,
        selectedLine.pathId,
        selectedLine.startNodeId,
        selectedLine.endNodeId
      )
      onRequestCanvasUpdate()
    }
    onClose()
  }

  const handleReverseSelectedPaths = useCallback(() => {
    if (!activeEditorGlyphId || selectedReversiblePathIds.length === 0) {
      onClose()
      return
    }

    reversePaths(activeEditorGlyphId, selectedReversiblePathIds)
    onClose()
    onRequestCanvasUpdate()
  }, [
    activeEditorGlyphId,
    onClose,
    onRequestCanvasUpdate,
    reversePaths,
    selectedReversiblePathIds,
  ])

  const handleCopySelection = useCallback(() => {
    void copySelection()
    onClose()
  }, [copySelection, onClose])

  const handleCutSelection = useCallback(() => {
    void cutSelection()
    onClose()
  }, [cutSelection, onClose])

  const handlePasteSelection = useCallback(() => {
    void pasteSelection()
    onClose()
  }, [onClose, pasteSelection])

  const showItems = (items: LockMenuItem[]) =>
    items.map(({ id, label, shortcut, isDisabled, run }) => (
      <ContextMenuButton
        key={id}
        isDisabled={isDisabled}
        shortcut={shortcut}
        onClick={() => {
          run()
          onClose()
        }}
      >
        {label}
      </ContextMenuButton>
    ))

  return (
    // The space before the menu gives way, so its size need not be known.
    <Flex
      position="absolute"
      inset={0}
      overflow="hidden"
      pointerEvents="none"
      zIndex={20}
    >
      <Box flex={`0 1 ${position.x}px`} minW={0} />
      <Flex direction="column" flexShrink={0} maxW="100%">
        <Box flex={`0 1 ${position.y}px`} minH={0} />
        <Box
          pointerEvents="auto"
          flexShrink={0}
          minW="168px"
          py="4px"
          bg="card"
          border="1px solid"
          borderColor="controlBorder"
          borderRadius="6px"
          boxShadow="0 10px 30px rgba(15, 23, 42, 0.18)"
          maxH="100%"
          overflowX="hidden"
          overflowY="auto"
          onClick={(event: React.MouseEvent<HTMLDivElement>) =>
            event.stopPropagation()
          }
        >
          <ContextMenuButton
            isDisabled={selectedNodeIds.length === 0 && !selectedSegment}
            onClick={handleCopySelection}
          >
            {t('editor.copy')}
          </ContextMenuButton>
          <ContextMenuButton
            isDisabled={selectedNodeIds.length === 0}
            onClick={handleCutSelection}
          >
            {t('editor.cut')}
          </ContextMenuButton>
          <ContextMenuButton onClick={handlePasteSelection}>
            {t('editor.paste')}
          </ContextMenuButton>
          {showItems(shapeItems)}
          <Box h="1px" my="4px" bg="muted" />
          <ContextMenuButton
            isDisabled={selectedLine?.type !== 'line'}
            onClick={handleConvertSelectedSegment}
          >
            {t('editor.convertToCubicCurve')}
          </ContextMenuButton>
          <ContextMenuButton
            isDisabled={selectedReversiblePathIds.length === 0}
            onClick={handleReverseSelectedPaths}
          >
            {t('editor.reverseSelectedContourDirection')}
          </ContextMenuButton>
          <ContextMenuButton
            isDisabled={!startPointTarget}
            onClick={handleSetStartPoint}
          >
            {t('editor.setStartPoint')}
          </ContextMenuButton>
          <ContextMenuButton
            isDisabled={selectedNodeIds.length < 2}
            onClick={handleReconnectSelectedNodes}
          >
            {t('editor.reconnectControlPoints')}
          </ContextMenuButton>
          {spacings.map(({ axis, updates }) => (
            <ContextMenuButton
              key={axis}
              onClick={() => {
                useStore
                  .getState()
                  .updateNodePositions(activeEditorGlyphId!, updates)
                onClose()
                onRequestCanvasUpdate()
              }}
            >
              {t(axis === 'y' ? 'editor.spaceEvenlyY' : 'editor.spaceEvenlyX')}
            </ContextMenuButton>
          ))}
          <Box h="1px" my="4px" bg="muted" />
          {showItems(lockItems)}
          <Box h="1px" my="4px" bg="muted" />
          <ContextMenuButton
            onClick={() => {
              onClose()
              onAddComment()
            }}
          >
            {t('editor.comments.addHere')}
          </ContextMenuButton>
          {/* They can come late and must not move the others. */}
          {partItems.length > 0 ? <Box h="1px" my="4px" bg="muted" /> : null}
          {showItems(partItems)}
        </Box>
      </Flex>
    </Flex>
  )
}

function ContextMenuButton({
  children,
  isDisabled = false,
  shortcut,
  onClick,
}: {
  children: ReactNode
  isDisabled?: boolean
  shortcut?: string
  onClick: () => void
}) {
  return (
    <Box
      display="block"
      w="100%"
      px="12px"
      py="8px"
      textAlign="left"
      fontSize="13px"
      color={isDisabled ? 'haze' : 'foreground'}
      cursor={isDisabled ? 'default' : 'pointer'}
      _hover={isDisabled ? undefined : { bg: 'muted' }}
      asChild
    >
      <button
        type="button"
        disabled={isDisabled}
        onClick={() => {
          if (!isDisabled) {
            onClick()
          }
        }}
      >
        {children}
        {shortcut ? (
          <Box
            as="kbd"
            float="right"
            ml={3}
            fontFamily="mono"
            fontSize="11px"
            color="mutedForeground"
            aria-hidden="true"
          >
            {shortcut}
          </Box>
        ) : null}
      </button>
    </Box>
  )
}

function getSelectedReversiblePathIds({
  activeEditorGlyphId,
  fontData,
  selectedNodeIds,
}: {
  activeEditorGlyphId: string | null
  fontData: FontData | null
  selectedNodeIds: string[]
}) {
  if (!fontData || !activeEditorGlyphId || selectedNodeIds.length === 0) {
    return []
  }

  const glyph = fontData.glyphs[activeEditorGlyphId]
  if (!glyph) {
    return []
  }

  const activeLayer = getGlyphLayer(glyph, null)
  if (!activeLayer) {
    return []
  }

  const selectedByPath = new Map<string, Set<string>>()
  for (const selectedNodeId of selectedNodeIds) {
    const [pathId, nodeId] = selectedNodeId.split(':')
    if (!pathId || !nodeId) {
      continue
    }
    const nodeIds = selectedByPath.get(pathId) ?? new Set<string>()
    nodeIds.add(nodeId)
    selectedByPath.set(pathId, nodeIds)
  }

  return activeLayer.paths.flatMap((path) => {
    const selectedIds = selectedByPath.get(path.id)
    if (
      !selectedIds ||
      path.nodes.length < 2 ||
      selectedIds.size !== path.nodes.length
    ) {
      return []
    }
    return [path.id]
  })
}

// A single on-curve node on a closed contour that is not already its start.
function getSelectedStartPointTarget({
  activeEditorGlyphId,
  fontData,
  selectedNodeIds,
}: {
  activeEditorGlyphId: string | null
  fontData: FontData | null
  selectedNodeIds: string[]
}): { pathId: string; nodeId: string } | null {
  if (!fontData || !activeEditorGlyphId || selectedNodeIds.length !== 1) {
    return null
  }

  const glyph = fontData.glyphs[activeEditorGlyphId]
  const activeLayer = glyph ? getGlyphLayer(glyph, null) : null
  if (!activeLayer) {
    return null
  }

  const [pathId, nodeId] = selectedNodeIds[0].split(':')
  if (!pathId || !nodeId) {
    return null
  }

  const path = activeLayer.paths.find((candidate) => candidate.id === pathId)
  if (!path || !path.closed) {
    return null
  }

  const index = path.nodes.findIndex((node) => node.id === nodeId)
  if (index <= 0) {
    // Not found, or already the start point.
    return null
  }

  const node = path.nodes[index]
  if (isOffCurveNode(node)) {
    return null
  }

  return { pathId, nodeId }
}
