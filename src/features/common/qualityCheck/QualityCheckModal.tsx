import { isClosedDialog } from '@/features/common/isClosedDialog'
import {
  Badge,
  Box,
  Button,
  HStack,
  Progress,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  Dialog,
  Portal,
} from '@chakra-ui/react'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { memo, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { FrameSelect, GraphUp, List, MessageText } from 'iconoir-react'
import {
  SlidingTabList,
  SlidingTabsContentGroup,
  SlidingTabsRoot,
} from '@/features/common/SlidingTabList'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { useFaultHabits } from '@/features/common/qualityCheck/hooks/useFaultHabits'
import { openMark } from '@/features/common/qualityCheck/outlineMarksStore'
import { useQualityReport } from '@/features/common/qualityCheck/hooks/useQualityReport'
import {
  listDismissedGlyphIds,
  useQualityDismissals,
} from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphCategories'
import { useStore } from '@/store'
import { LintPanel } from '@/features/common/qualityCheck/components/LintPanel'
import { MixedProofPanel } from '@/features/common/qualityCheck/components/MixedProofPanel'
import { GrayProofPanel } from '@/features/common/qualityCheck/components/GrayProofPanel'
import { StructurePanel } from '@/features/common/qualityCheck/components/StructurePanel'
import type { QualityCheckMode } from '@/features/common/qualityCheck/types'
import {
  listScopeGlyphIds,
  type QualityIssue,
  type QualityScope,
} from '@/lib/qualityCheck/qualityLint'
import { mixedProofPresets } from '@/lib/qualityCheck/qualityProof'
import { useTranslation } from 'react-i18next'

interface QualityCheckModalProps {
  isOpen: boolean
  onClose: () => void
  /** 'font'＝右上角入口檢查全部字；'selected'＝總覽複選後只檢查選取的字 */
  mode?: QualityCheckMode
  initialScope?: Exclude<QualityScope, 'selected'>
  selectedGlyphIds?: string[]
}

const scopeOptions: Array<{
  id: Exclude<QualityScope, 'current' | 'selected'>
  labelKey: string
}> = [
  { id: 'changed', labelKey: 'qualityCheck.scope.changed' },
  { id: 'font', labelKey: 'qualityCheck.scope.font' },
]

const EMPTY_SELECTED_GLYPH_IDS: string[] = []

const scopeLabelKeys: Record<QualityScope, string> = {
  changed: 'qualityCheck.scope.changed',
  current: 'qualityCheck.scope.current',
  selected: 'qualityCheck.scope.selected',
  font: 'qualityCheck.scope.font',
}

type FontQualityScope = Exclude<QualityScope, 'current' | 'selected'>

export function QualityCheckModal({
  isOpen,
  onClose,
  mode = 'font',
  initialScope = 'changed',
  selectedGlyphIds = EMPTY_SELECTED_GLYPH_IDS,
}: QualityCheckModalProps) {
  if (mode === 'selected') {
    return (
      <SelectedGlyphQualityCheckModal
        isOpen={isOpen}
        onClose={onClose}
        selectedGlyphIds={selectedGlyphIds}
      />
    )
  }

  return (
    <FontQualityCheckModal
      isOpen={isOpen}
      onClose={onClose}
      initialScope={initialScope}
    />
  )
}

export const FontQualityCheckModal = memo(function FontQualityCheckModal({
  isOpen,
  onClose,
  onGoToGlyph,
  initialScope = 'changed',
}: Pick<QualityCheckModalProps, 'isOpen' | 'onClose' | 'initialScope'> & {
  onGoToGlyph?: () => void
}) {
  const [scope, setScope] = useState<FontQualityScope>(
    initialScope === 'font' ? 'font' : 'changed'
  )

  return (
    <QualityCheckDialog
      isOpen={isOpen}
      onClose={onClose}
      onGoToGlyph={onGoToGlyph}
      scope={scope}
      scopeControl={<ScopeSelector scope={scope} onScopeChange={setScope} />}
    />
  )
}, isClosedDialog)

export function SelectedGlyphQualityCheckModal({
  isOpen,
  onClose,
  selectedGlyphIds = EMPTY_SELECTED_GLYPH_IDS,
}: Pick<QualityCheckModalProps, 'isOpen' | 'onClose' | 'selectedGlyphIds'>) {
  return (
    <QualityCheckDialog
      isOpen={isOpen}
      onClose={onClose}
      scope="selected"
      selectedGlyphIds={selectedGlyphIds}
    />
  )
}

function QualityCheckDialog({
  isOpen,
  onClose,
  onGoToGlyph,
  scope,
  selectedGlyphIds = EMPTY_SELECTED_GLYPH_IDS,
  scopeControl = null,
}: {
  isOpen: boolean
  onClose: () => void
  onGoToGlyph?: () => void
  scope: QualityScope
  selectedGlyphIds?: string[]
  scopeControl?: ReactNode
}) {
  const { t } = useTranslation()
  const [activeTabIndex, setActiveTabIndex] = useState(0)
  const [proofText, setProofText] = useState(mixedProofPresets[0])
  const fontData = useStore((state) => state.fontData)
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const localDirtyGlyphIds = useStore((state) => state.localDirtyGlyphIds)
  const localDeletedGlyphIds = useStore((state) => state.localDeletedGlyphIds)
  const addGlyphToEditor = useStore((state) => state.addGlyphToEditor)
  const setEditorTextState = useStore((state) => state.setEditorTextState)
  const setWorkspaceView = useStore((state) => state.setWorkspaceView)
  const setActiveMasterId = useStore((state) => state.setActiveMasterId)
  const dismissals = useQualityDismissals()
  const faultHabits = useFaultHabits(isOpen)
  const { isCounting, quietKinds } = faultHabits
  const isWholeFontScope = scope === 'font'
  const scopeLabel = t(scopeLabelKeys[scope])
  const qualityTabLabels = [
    <TabLabel key="lint" icon={<List width={15} height={15} />}>
      {t('qualityCheck.tabs.lint')}
    </TabLabel>,
    <TabLabel key="mixed-proof" icon={<MessageText width={15} height={15} />}>
      {t('qualityCheck.tabs.mixedProof')}
    </TabLabel>,
    <TabLabel key="gray-proof" icon={<GraphUp width={15} height={15} />}>
      {t('qualityCheck.tabs.grayProof')}
    </TabLabel>,
    <TabLabel key="structure" icon={<FrameSelect width={15} height={15} />}>
      {t('qualityCheck.tabs.structure')}
    </TabLabel>,
  ]
  useEffect(() => {
    if (!isOpen) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      setActiveTabIndex(0)
    }, 0)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [isOpen, scope])

  const glyphIds = useMemo(
    () =>
      isOpen
        ? listScopeGlyphIds({
            fontData,
            scope,
            selectedGlyphId,
            selectedGlyphIds,
            dirtyGlyphIds: localDirtyGlyphIds,
          })
        : EMPTY_SELECTED_GLYPH_IDS,
    [
      fontData,
      isOpen,
      localDirtyGlyphIds,
      scope,
      selectedGlyphId,
      selectedGlyphIds,
    ]
  )
  const {
    report,
    progress: { isPending: isReportPending, checkedCount, unreadCount },
  } = useQualityReport({
    fontData,
    glyphIds,
    deletedCount: scope === 'changed' ? localDeletedGlyphIds.length : null,
    quietKinds,
    isNeeded: isOpen,
  })
  const { habitKinds, issues, summary } = report
  const glyphs = useMemo(
    () =>
      glyphIds.flatMap((id) => {
        const glyph = fontData?.glyphs[id]
        return isGlyphGeometryLoaded(glyph) ? glyph! : []
      }),
    [fontData, glyphIds]
  )
  const isInDoubt = isCounting && habitKinds.length > 0
  const outlineDismissedIds = useMemo(() => {
    const checked = new Set(report.glyphIds)
    return listDismissedGlyphIds(dismissals, 'outline').filter((glyphId) =>
      checked.has(glyphId)
    )
  }, [dismissals, report.glyphIds])
  const displayValue = (value: number | string) =>
    isReportPending ? '...' : value
  const displayGlyphCount = isReportPending
    ? '...'
    : t('qualityCheck.summary.glyphCount', { count: summary.glyphCount })
  const handleLocateGlyph = (glyphId: string) => {
    const glyph = fontData?.glyphs[glyphId]
    // Going from one to the next must not leave them all in the line.
    if (glyph && useStore.getState().editorGlyphIds.length <= 1) {
      setEditorTextState(getGlyphDisplayCharacter(glyph) ?? '', [glyphId], 1, 0)
    } else {
      addGlyphToEditor(glyphId)
    }
    setWorkspaceView('editor')
  }
  const handleLocateIssue = ({ faultId, glyphId, masterId }: QualityIssue) => {
    if (masterId && fontData?.sources?.[masterId]) setActiveMasterId(masterId)
    handleLocateGlyph(glyphId)
    if (faultId) openMark({ glyphId, faultId, from: 'list' })
    onClose()
    onGoToGlyph?.()
  }

  return (
    <Dialog.Root
      open={isOpen}
      size="xl"
      onOpenChange={(e) => {
        if (!e.open) {
          onClose()
        }
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content maxH="86vh">
            <Dialog.Header pr={14}>
              <Stack
                direction={{ base: 'column', md: 'row' }}
                align={{ base: 'stretch', md: 'center' }}
                justify="space-between"
                gap={3}
              >
                <Box>
                  <HStack gap={3} align="center">
                    <Text as="span">{t('qualityCheck.title')}</Text>
                    {!isWholeFontScope ? (
                      <Badge colorPalette="orange">
                        {scopeLabel} {glyphIds.length.toLocaleString()}
                      </Badge>
                    ) : null}
                  </HStack>
                  <Text
                    fontSize="xs"
                    color="mutedForeground"
                    fontWeight="800"
                    mt={1}
                  >
                    {isWholeFontScope
                      ? t('qualityCheck.description.font')
                      : t('qualityCheck.description.focused', {
                          scope: scopeLabel,
                        })}
                  </Text>
                </Box>
                {scopeControl}
              </Stack>
            </Dialog.Header>
            <DialogCloseButton />
            <Dialog.Body overflowY="auto">
              <Stack gap={4}>
                <SimpleGrid
                  columns={{
                    base: 2,
                    md: summary.deletedCount === null ? 5 : 6,
                  }}
                  gap={3}
                >
                  <SummaryTile
                    label={t('qualityCheck.summary.scope')}
                    value={scopeLabel}
                  />
                  <SummaryTile
                    label={t('qualityCheck.summary.glyphs')}
                    value={displayGlyphCount}
                  />
                  <SummaryTile
                    label={t('qualityCheck.summary.blocking')}
                    value={displayValue(summary.blockingCount)}
                    tone="red"
                  />
                  <SummaryTile
                    label={t('qualityCheck.summary.warning')}
                    value={
                      isInDoubt ? '...' : displayValue(summary.warningCount)
                    }
                    tone="orange"
                  />
                  <SummaryTile
                    label={t('qualityCheck.summary.info')}
                    value={displayValue(summary.infoCount)}
                  />
                  {summary.deletedCount === null ? null : (
                    <SummaryTile
                      label={t('qualityCheck.summary.deleted')}
                      value={displayValue(summary.deletedCount)}
                    />
                  )}
                </SimpleGrid>

                <SlidingTabsRoot
                  colorPalette="yellow"
                  value={String(activeTabIndex)}
                  onValueChange={(details) =>
                    setActiveTabIndex(Number(details.value))
                  }
                >
                  <SlidingTabList
                    activeIndex={activeTabIndex}
                    labels={qualityTabLabels}
                    layoutGroupId="quality-check-tabs"
                    w="100%"
                  />

                  <SlidingTabsContentGroup>
                    <Tabs.Content value="0" px={0}>
                      {isReportPending ? (
                        <ReportLoadingPanel
                          checkedCount={checkedCount}
                          glyphCount={glyphIds.length}
                        />
                      ) : (
                        <LintPanel
                          issues={issues}
                          faultHabits={{
                            ...faultHabits,
                            isCounting: isInDoubt,
                            habits: faultHabits.habits.filter(({ kind }) =>
                              habitKinds.includes(kind)
                            ),
                          }}
                          dismissedGlyphIds={outlineDismissedIds}
                          glyphCount={summary.glyphCount}
                          unreadCount={unreadCount}
                          onLocateIssue={handleLocateIssue}
                        />
                      )}
                    </Tabs.Content>
                    <Tabs.Content value="1" px={0}>
                      <MixedProofPanel
                        fontData={fontData}
                        scopedGlyphs={glyphs}
                        scope={scope}
                        proofText={proofText}
                        onProofTextChange={setProofText}
                      />
                    </Tabs.Content>
                    <Tabs.Content value="2" px={0}>
                      <GrayProofPanel
                        fontData={fontData}
                        scopedGlyphs={glyphs}
                        scope={scope}
                      />
                    </Tabs.Content>
                    <Tabs.Content value="3" px={0}>
                      <StructurePanel
                        fontData={fontData}
                        scopedGlyphs={glyphs}
                        scope={scope}
                        onLocateGlyph={handleLocateGlyph}
                      />
                    </Tabs.Content>
                  </SlidingTabsContentGroup>
                </SlidingTabsRoot>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer gap={3}>
              <Button variant="ghost" onClick={onClose}>
                {t('common.close')}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string
  value: number | string
  tone?: 'red' | 'orange'
}) {
  return (
    <Box
      borderWidth={1}
      borderColor="border"
      bg={tone ? `${tone}.subtle` : 'card'}
      p={3}
    >
      <Text fontSize="xs" color="mutedForeground" fontWeight="800">
        {label}
      </Text>
      <Text fontSize="2xl" fontFamily="mono" fontWeight="900">
        {value}
      </Text>
    </Box>
  )
}

function ReportLoadingPanel({
  checkedCount,
  glyphCount,
}: {
  checkedCount: number
  glyphCount: number
}) {
  const { t } = useTranslation()

  return (
    <Box borderWidth={1} borderColor="border" bg="card" p={6} role="status">
      <Text fontSize="sm" color="mutedForeground" fontWeight="800">
        {checkedCount > 0
          ? t('qualityCheck.checkedCount', {
              checked: checkedCount.toLocaleString(),
              total: glyphCount.toLocaleString(),
            })
          : t('qualityCheck.loadingReport')}
      </Text>
      {checkedCount > 0 ? (
        <Progress.Root
          size="xs"
          mt={3}
          value={checkedCount}
          max={glyphCount}
          aria-hidden="true"
        >
          <Progress.Track>
            <Progress.Range />
          </Progress.Track>
        </Progress.Root>
      ) : null}
    </Box>
  )
}

function ScopeSelector({
  scope,
  onScopeChange,
}: {
  scope: FontQualityScope
  onScopeChange: (scope: FontQualityScope) => void
}) {
  const { t } = useTranslation()

  return (
    <HStack
      gap={1}
      bg="muted"
      borderRadius="full"
      p={1}
      w={{ base: '100%', md: 'fit-content' }}
      overflowX="auto"
    >
      {scopeOptions.map((option) => (
        <Button
          key={option.id}
          size="xs"
          flexShrink={0}
          borderRadius="full"
          variant={scope === option.id ? 'solid' : 'ghost'}
          onClick={() => onScopeChange(option.id)}
        >
          {t(option.labelKey)}
        </Button>
      ))}
    </HStack>
  )
}

function TabLabel({
  icon,
  children,
}: {
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <HStack gap={2}>
      {icon}
      <Text as="span">{children}</Text>
    </HStack>
  )
}
