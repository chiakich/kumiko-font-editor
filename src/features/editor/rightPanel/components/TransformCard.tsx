import { Button, Stack, Text } from '@chakra-ui/react'
import { toaster } from '@/components/ui/toaster'
import { Tooltip } from '@/components/ui/tooltip'
import { Refresh } from 'iconoir-react'
import { Fragment, useCallback, useMemo, useState, type ReactNode } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import type { PathBooleanOperation } from '@/lib/pathBooleanOperations'
import { Section } from '@/features/common/section/Section'
import { FoldedRow } from '@/features/editor/windows/FoldedRow'
import {
  ScaleActionGroup,
  SkewIcon,
  TransformActionRow,
  type SkewAxis,
} from '@/features/common/transform/components/TransformActionControls'
import {
  MirrorControls,
  OffsetControls,
} from '@/features/common/transform/components/TransformPanelSections'
import {
  listTouchedShapes,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import { AlignControls } from '@/features/editor/rightPanel/components/AlignControls'
import { useSelectionResize } from '@/features/editor/resize/useSelectionResize'
import { hasOffsetableContour } from '@/lib/outlineOffset'
import {
  PathOpsControls,
  TransformFrameControls,
} from '@/features/editor/rightPanel/components/TransformPanelSections'
import {
  buildFieldCommitUpdates,
  buildMirrorUpdates,
  buildRotatedUpdates,
  buildScaledUpdates,
  buildSkewedUpdates,
  formatTransformNumber,
  getSelectedNodes,
  getSelectionBounds,
  parseTransformNumber,
  type NodePositionUpdate,
  type TransformField,
  type TransformOrigin,
} from '@/features/common/transform/utils/transformGeometry'
import { readBlockSelection } from '@/features/common/transform/utils/contourBlocks'
import { PartWeightSection } from '@/features/editor/partWeight/PartWeightSection'
import { useIsWide } from '@/features/editor/windows/windowSize'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useTranslation } from 'react-i18next'

interface TransformCardProps {
  glyph: GlyphData | null
  selectedNodeIds: string[]
  onMoveSelection: (updates: NodePositionUpdate[]) => void
  onPathOperation: (operation: PathBooleanOperation, pathIds: string[]) => void
  // Stands below the place and size, but on a phone above them for a point.
  children?: ReactNode
  isAboutPoint?: boolean
  onOutlineOffset: (
    distance: number,
    cleanup: boolean,
    pathIds: string[] | null
  ) => void
}

type TransformActionField = 'rotate' | 'scaleX' | 'scaleY' | 'skewX' | 'skewY'
type ScaleAxis = 'x' | 'y'

export function TransformCard({
  glyph,
  selectedNodeIds,
  onMoveSelection,
  onPathOperation,
  onOutlineOffset,
  children,
  isAboutPoint = false,
}: TransformCardProps) {
  const { t } = useTranslation()

  const selectedNodes = useMemo(
    () =>
      getSelectedNodes(glyph ? activeLayer(glyph).paths : [], selectedNodeIds),
    [glyph, selectedNodeIds]
  )
  const lockedPathIds = useLockedPathIds(glyph)
  const unlockedPaths = useMemo(
    () =>
      (glyph ? activeLayer(glyph).paths : []).filter(
        ({ id }) => !lockedPathIds.has(id)
      ),
    [glyph, lockedPathIds]
  )
  const canOffset = useMemo(
    () => hasOffsetableContour(unlockedPaths),
    [unlockedPaths]
  )
  const bounds = useMemo(
    () => getSelectionBounds(selectedNodes),
    [selectedNodes]
  )
  const blockSelection = useMemo(
    () =>
      readBlockSelection(
        glyph ? activeLayer(glyph).paths : [],
        selectedNodeIds,
        lockedPathIds
      ),
    [glyph, lockedPathIds, selectedNodeIds]
  )
  const { movingNodes, resizeSelection, carry } = useSelectionResize(
    glyph,
    selectedNodeIds,
    onMoveSelection
  )
  const selectedClosedPathIds = useMemo(() => {
    const selectedPathIds = new Set(
      selectedNodeIds.flatMap((selectionKey) => {
        const [pathId] = selectionKey.split(':')
        return pathId ? [pathId] : []
      })
    )
    return (glyph ? activeLayer(glyph).paths : [])
      .filter((path) => selectedPathIds.has(path.id) && path.closed)
      .map((path) => path.id)
  }, [glyph, selectedNodeIds])
  const [focusedField, setFocusedField] = useState<TransformField | null>(null)
  // Null until something is typed, as the shown value is a rounded one.
  const [draftValue, setDraftValue] = useState<string | null>(null)
  const [origin, setOrigin] = useState<TransformOrigin>({
    x: 'center',
    y: 'middle',
  })
  const [isScaleLocked, setIsScaleLocked] = useState(true)
  const [offsetDraft, setOffsetDraft] = useState('10')
  const [cleanupOverlaps, setCleanupOverlaps] = useState(true)
  const [actionDrafts, setActionDrafts] = useState<
    Record<TransformActionField, string>
  >({
    rotate: '15',
    scaleX: '110',
    scaleY: '110',
    skewX: '10',
    skewY: '10',
  })
  const boundsValues = useMemo(
    () => ({
      x: formatTransformNumber(bounds?.xMin),
      y: formatTransformNumber(bounds?.yMin),
      width: formatTransformNumber(bounds?.width),
      height: formatTransformNumber(bounds?.height),
    }),
    [bounds]
  )

  const commitField = (field: TransformField, value: string) => {
    if (!bounds || selectedNodes.length === 0 || value.trim() === '') {
      return
    }

    const updates = buildFieldCommitUpdates(
      field,
      value,
      movingNodes,
      bounds,
      origin
    )
    if (updates.length > 0) {
      resizeSelection(updates)
    }
  }

  const handleFieldChange = (field: TransformField, value: string) => {
    void field
    setDraftValue(value)
  }

  const handleFieldBlur = (field: TransformField) => {
    setFocusedField(null)
    if (draftValue !== null) {
      commitField(field, draftValue)
    }
    setDraftValue(null)
  }

  const stepField = (field: TransformField, delta: number) => {
    const typed = focusedField === field ? draftValue : null
    const currentValue = typed ?? boundsValues[field]
    const nextValue = String(parseTransformNumber(currentValue) + delta)
    if (focusedField === field) {
      setDraftValue(null)
    }
    commitField(field, nextValue)
  }

  const applyMirror = (axis: 'x' | 'y') => {
    if (!bounds || selectedNodes.length === 0) {
      return
    }

    onMoveSelection(
      carry(buildMirrorUpdates(movingNodes, bounds, axis, origin))
    )
  }

  const applyRotationStep = (direction: 1 | -1) => {
    if (!bounds || selectedNodes.length === 0) {
      return
    }

    const amount = Number.parseFloat(actionDrafts.rotate)
    if (!Number.isFinite(amount) || amount === 0) {
      return
    }

    onMoveSelection(
      buildRotatedUpdates(movingNodes, bounds, amount * direction, origin)
    )
  }

  const applyScaleStep = (axis: ScaleAxis, direction: 1 | -1) => {
    if (!bounds || selectedNodes.length === 0) {
      return
    }

    const field = axis === 'x' ? 'scaleX' : 'scaleY'
    const amount = Number.parseFloat(actionDrafts[field])
    if (!Number.isFinite(amount) || amount <= 0 || amount === 100) {
      return
    }

    const factor = direction === 1 ? amount / 100 : 100 / amount
    const scaleX = isScaleLocked || axis === 'x' ? factor : 1
    const scaleY = isScaleLocked || axis === 'y' ? factor : 1
    resizeSelection(
      buildScaledUpdates(movingNodes, bounds, scaleX, scaleY, origin)
    )
  }

  const applySkewStep = (axis: SkewAxis, direction: 1 | -1) => {
    if (!bounds || selectedNodes.length === 0) {
      return
    }

    const field = axis === 'x' ? 'skewX' : 'skewY'
    const amount = Number.parseFloat(actionDrafts[field])
    if (!Number.isFinite(amount) || amount === 0) {
      return
    }

    onMoveSelection(
      buildSkewedUpdates(
        movingNodes,
        bounds,
        axis === 'x' ? amount * direction : 0,
        axis === 'y' ? amount * direction : 0,
        origin
      )
    )
  }

  const applyOffset = useStableCallback((direction: 1 | -1) => {
    const amount = Number.parseFloat(offsetDraft)
    if (!Number.isFinite(amount) || amount === 0) {
      return
    }
    // With a selection, offset only the selected contours; otherwise all that
    // are not locked. Offset needs full-contour context, so it works per path, not per
    // node.
    const selectedPathIds = Array.from(
      new Set(
        selectedNodeIds.flatMap((selectionKey) => {
          const [pathId] = selectionKey.split(':')
          return pathId ? [pathId] : []
        })
      )
    )
    onOutlineOffset(
      amount * direction,
      cleanupOverlaps,
      selectedPathIds.length > 0
        ? selectedPathIds
        : lockedPathIds.size > 0
          ? unlockedPaths.map(({ id }) => id)
          : null
    )
  })
  const stepOffset = useCallback(
    (delta: number) =>
      setOffsetDraft((current) =>
        String(parseTransformNumber(current || '0') + delta)
      ),
    []
  )
  const makeThinner = useCallback(() => applyOffset(-1), [applyOffset])
  const makeBolder = useCallback(() => applyOffset(1), [applyOffset])
  const toggleCleanup = useCallback(
    () => setCleanupOverlaps((current) => !current),
    []
  )

  const applyPathOperation = (
    operation: PathBooleanOperation,
    pathIds: string[]
  ) => {
    // These work on whole shapes, such as an outline with a hole drawn later.
    if (
      glyph &&
      lockedPathIds.size > 0 &&
      [...listTouchedShapes(activeLayer(glyph).paths, pathIds)].some((id) =>
        lockedPathIds.has(id)
      )
    ) {
      toaster.create({
        title: t('editor.locks.holeOfLocked'),
        type: 'info',
        duration: 3200,
        closable: true,
      })
      return
    }
    onPathOperation(operation, pathIds)
  }

  const setActionDraft = (field: TransformActionField, value: string) => {
    setActionDrafts((current) => ({ ...current, [field]: value }))
  }

  const stepActionDraft = (field: TransformActionField, delta: number) => {
    setActionDrafts((current) => {
      const fallback = field === 'scaleX' || field === 'scaleY' ? '100' : '0'
      const nextValue = String(
        parseTransformNumber(current[field] || fallback) + delta
      )
      if (isScaleLocked && (field === 'scaleX' || field === 'scaleY')) {
        return {
          ...current,
          scaleX: nextValue,
          scaleY: nextValue,
        }
      }
      return {
        ...current,
        [field]: nextValue,
      }
    })
  }

  const isDisabled = selectedNodes.length === 0
  const isWide = useIsWide()
  const isPointFirst = isAboutPoint && !isWide
  const selectedContourCount = new Set(
    selectedNodes.map(({ pathId }) => pathId)
  ).size
  const canApplyPathOps = selectedClosedPathIds.length >= 2

  // The same one in both places, or it would lose the focus when it moves up.
  const about = <Fragment key="about">{children}</Fragment>

  return (
    <>
      {isPointFirst ? about : null}
      {/* In sight above the keyboard of a phone. */}
      {isWide ? null : <PartWeightSection />}
      {isDisabled ? null : (
        <Section
          title={t('editor.frame')}
          aside={
            <Text fontSize="xs" color="mutedForeground">
              {blockSelection.points.length > 0
                ? t('editor.selectedPoints', { count: selectedNodes.length })
                : t('editor.selectedContours', {
                    count: selectedContourCount,
                  })}
            </Text>
          }
        >
          <TransformFrameControls
            origin={origin}
            isDisabled={isDisabled}
            onOriginChange={setOrigin}
            focusedField={focusedField}
            draftValue={
              draftValue ?? (focusedField ? boundsValues[focusedField] : '')
            }
            boundsValues={boundsValues}
            onFocus={(field) => {
              setFocusedField(field)
              setDraftValue(null)
            }}
            onFieldChange={handleFieldChange}
            onBlur={handleFieldBlur}
            onStep={stepField}
          />
        </Section>
      )}
      {isPointFirst ? null : about}
      {isWide ? <PartWeightSection /> : null}
      {isDisabled ? null : (
        <AlignControls
          selection={blockSelection}
          advance={glyph ? activeLayer(glyph).metrics.width : 0}
          onMove={(updates) => onMoveSelection(carry(updates))}
        />
      )}
      <FoldedRow id="offset" label={t('editor.offset')}>
        <Text fontSize="xs" color="mutedForeground" mb={2}>
          {t('editor.offsetNote')}
        </Text>
        <OffsetControls
          label={t('editor.offsetEachSide')}
          value={offsetDraft}
          cleanup={cleanupOverlaps}
          isDisabled={!canOffset}
          onChange={setOffsetDraft}
          onStep={stepOffset}
          onThin={makeThinner}
          onEmbolden={makeBolder}
          onCleanupToggle={toggleCleanup}
        />
      </FoldedRow>
      {isDisabled ? null : (
        <>
          <FoldedRow id="turn" label={t('editor.turn')}>
            <Stack gap={3}>
              <ScaleActionGroup
                scaleX={actionDrafts.scaleX}
                scaleY={actionDrafts.scaleY}
                isDisabled={isDisabled}
                isScaleLocked={isScaleLocked}
                onScaleXChange={(value) => {
                  setActionDraft('scaleX', value)
                  if (isScaleLocked) setActionDraft('scaleY', value)
                }}
                onScaleYChange={(value) => {
                  setActionDraft('scaleY', value)
                  if (isScaleLocked) setActionDraft('scaleX', value)
                }}
                onScaleXStep={(delta) => stepActionDraft('scaleX', delta)}
                onScaleYStep={(delta) => stepActionDraft('scaleY', delta)}
                onScaleXDown={() => applyScaleStep('x', -1)}
                onScaleXUp={() => applyScaleStep('x', 1)}
                onScaleYDown={() => applyScaleStep('y', -1)}
                onScaleYUp={() => applyScaleStep('y', 1)}
                onToggleLock={() => setIsScaleLocked((current) => !current)}
              />
              <TransformActionRow
                label={t('editor.rotate')}
                value={actionDrafts.rotate}
                unit="°"
                isDisabled={isDisabled}
                leftLabel={t('editor.rotateLeft')}
                rightLabel={t('editor.rotateRight')}
                leftIcon={
                  <Refresh
                    width={16}
                    height={16}
                    style={{ transform: 'scaleX(-1)' }}
                  />
                }
                rightIcon={<Refresh width={16} height={16} />}
                onChange={(value) => setActionDraft('rotate', value)}
                onStep={(delta) => stepActionDraft('rotate', delta)}
                onLeft={() => applyRotationStep(-1)}
                onRight={() => applyRotationStep(1)}
              />
              <TransformActionRow
                label={t('editor.skewX')}
                value={actionDrafts.skewX}
                unit="°"
                isDisabled={isDisabled}
                leftLabel={t('editor.skewXLeft')}
                rightLabel={t('editor.skewXRight')}
                leftIcon={<SkewIcon axis="x" direction={-1} />}
                rightIcon={<SkewIcon axis="x" direction={1} />}
                onChange={(value) => setActionDraft('skewX', value)}
                onStep={(delta) => stepActionDraft('skewX', delta)}
                onLeft={() => applySkewStep('x', -1)}
                onRight={() => applySkewStep('x', 1)}
              />
              <TransformActionRow
                label={t('editor.skewY')}
                value={actionDrafts.skewY}
                unit="°"
                isDisabled={isDisabled}
                leftLabel={t('editor.skewYDown')}
                rightLabel={t('editor.skewYUp')}
                leftIcon={<SkewIcon axis="y" direction={1} />}
                rightIcon={<SkewIcon axis="y" direction={-1} />}
                onChange={(value) => setActionDraft('skewY', value)}
                onStep={(delta) => stepActionDraft('skewY', delta)}
                onLeft={() => applySkewStep('y', -1)}
                onRight={() => applySkewStep('y', 1)}
              />
              <Tooltip content={t('editor.rotate90Degrees')}>
                <Button
                  aria-label={t('editor.rotate90Degrees')}
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onMoveSelection(
                      bounds
                        ? buildRotatedUpdates(movingNodes, bounds, 90, origin)
                        : []
                    )
                  }
                >
                  <Refresh width={16} height={16} aria-hidden="true" />
                  {t('editor.rotateNinety')}
                </Button>
              </Tooltip>
              <MirrorControls isDisabled={isDisabled} onMirror={applyMirror} />
            </Stack>
          </FoldedRow>
          <FoldedRow
            id="combine"
            label={t('editor.combine')}
            state={{
              text: canApplyPathOps
                ? t('editor.selectedContours', {
                    count: selectedClosedPathIds.length,
                  })
                : t('editor.combineNeedsTwo'),
            }}
          >
            <PathOpsControls
              canApply={canApplyPathOps}
              selectedClosedPathIds={selectedClosedPathIds}
              onPathOperation={applyPathOperation}
            />
          </FoldedRow>
        </>
      )}
    </>
  )
}
