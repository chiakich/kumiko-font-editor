import {
  Box,
  Button,
  chakra,
  Dialog,
  HStack,
  Portal,
  Spinner,
  Text,
} from '@chakra-ui/react'
import { memo, useMemo, useState } from 'react'
import { getCharacterFont } from '@/design/typography'
import { useTranslation } from 'react-i18next'
import { VirtuosoGrid } from 'react-virtuoso'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { toaster } from '@/components/ui/toaster'
import {
  usePartBatch,
  type PartBatchItem,
  type PartBatchView,
} from '@/features/editor/leftPanel/hooks/usePartBatch'
import type { PartBatchSource } from '@/features/editor/leftPanel/hooks/usePartForms'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'
import { useStore } from '@/store'

const VIEWS: PartBatchView[] = ['missing', 'existing', 'check']

const BatchList = chakra('div', {
  base: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))',
    gap: 2,
  },
})

const BatchPreview = memo(function BatchPreview({
  item,
}: {
  item: PartBatchItem
}) {
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm ?? 1000)
  const [kept, removed, added] = useMemo(
    () =>
      [item.kept, item.removed, item.added].map((paths) =>
        buildPathSvg({ paths })
      ),
    [item]
  )
  return (
    <chakra.svg
      viewBox={`0 0 ${unitsPerEm} ${unitsPerEm * 1.05}`}
      style={{ width: '100%', height: 'auto' }}
      aria-hidden
    >
      <g transform={`matrix(1 0 0 -1 0 ${unitsPerEm * 0.9})`}>
        <path d={kept} fill="currentColor" fillOpacity={0.6} />
        <chakra.path d={removed} fill="red.500" fillOpacity={0.5} />
        <chakra.path d={added} fill="blue.400" />
      </g>
    </chakra.svg>
  )
})

interface PartBatchDialogProps {
  source: PartBatchSource
  onClose: () => void
}

export function PartBatchDialog({ source, onClose }: PartBatchDialogProps) {
  const { t } = useTranslation()
  const batch = usePartBatch(source)
  const [chosenView, setChosenView] = useState<PartBatchView | null>(null)
  const [isApplying, setIsApplying] = useState(false)
  const view =
    chosenView ?? VIEWS.find((key) => batch.groups[key].length > 0) ?? 'missing'
  const items = batch.groups[view]
  const masterName = useStore((state) => {
    const sources = state.fontData?.sources ?? {}
    return Object.keys(sources).length > 1
      ? (sources[source.layerId]?.name ?? source.layerId)
      : null
  })
  const notes = [
    batch.hasFailed && t('partBatch.planFailed'),
    batch.isUnusualSource &&
      t('partBatch.unusualSource', { character: source.character }),
    batch.hasNoReference &&
      view === 'missing' &&
      items.length > 0 &&
      t('partBatch.noReference'),
    masterName && t('partBatch.oneMaster', { master: masterName }),
    view === 'check' && items.length > 0 && t('partBatch.checkHint'),
  ].filter((note): note is string => Boolean(note))
  const allSelected = items.length > 0 && items.every(batch.isSelected)

  const apply = async () => {
    setIsApplying(true)
    try {
      const changed = await batch.apply()
      const skippedCount = batch.selected.length - changed.length
      toaster.create({
        title: t('partBatch.applied', { count: changed.length }),
        description:
          skippedCount > 0
            ? t('partBatch.skipped', { count: skippedCount })
            : t('partBatch.undoHint'),
        type: changed.length > 0 ? 'success' : 'warning',
        duration: 4200,
        closable: true,
      })
      onClose()
    } catch (error) {
      console.warn('Copying the component failed.', error)
      toaster.create({
        title: t('partBatch.failed'),
        type: 'error',
        duration: 4200,
        closable: true,
      })
      setIsApplying(false)
    }
  }

  return (
    <Dialog.Root
      open
      size="xl"
      placement="center"
      scrollBehavior="inside"
      onOpenChange={({ open }) => {
        if (!open && !isApplying) {
          onClose()
        }
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content borderRadius="lg" h="min(720px, 90dvh)">
            <DialogCloseButton />
            <Dialog.Header flexDirection="column" alignItems="flex-start">
              <Dialog.Title>
                {t('partBatch.title', { part: source.slot.form })}
              </Dialog.Title>
              <Text fontSize="sm" color="mutedForeground">
                {t('partBatch.description', { character: source.character })}
              </Text>
            </Dialog.Header>
            <Dialog.Body
              display="flex"
              flexDirection="column"
              gap={3}
              overflow="hidden"
            >
              <HStack gap={2} flexWrap="wrap">
                {VIEWS.map((key) => (
                  <Button
                    key={key}
                    size="sm"
                    variant={key === view ? 'solid' : 'outline'}
                    aria-pressed={key === view}
                    onClick={() => setChosenView(key)}
                  >
                    {t(`partBatch.${key}`, { count: batch.groups[key].length })}
                  </Button>
                ))}
                <Box role="status" display="flex">
                  {batch.isPlanning ? (
                    <Spinner
                      size="sm"
                      color="primary"
                      aria-label={t('partBatch.planning')}
                    />
                  ) : null}
                </Box>
                <Button
                  size="sm"
                  variant="ghost"
                  ms="auto"
                  disabled={items.length === 0 || batch.isPlanning}
                  onClick={() => batch.setSelected(items, !allSelected)}
                >
                  {t(
                    allSelected ? 'partBatch.clearAll' : 'partBatch.selectAll'
                  )}
                </Button>
              </HStack>
              {notes.map((note) => (
                <Text key={note} fontSize="xs" color="mutedForeground">
                  {note}
                </Text>
              ))}
              {items.length > 0 ? (
                <Box flex={1} minH={0}>
                  <VirtuosoGrid
                    key={view}
                    style={{ height: '100%' }}
                    totalCount={items.length}
                    components={{ List: BatchList }}
                    increaseViewportBy={200}
                    itemContent={(index) => {
                      const item = items[index]!
                      const isSelected = batch.isSelected(item)
                      return (
                        <Button
                          variant="outline"
                          w="100%"
                          h="auto"
                          minW={0}
                          p={1}
                          flexDirection="column"
                          gap={0}
                          borderWidth="2px"
                          borderColor={isSelected ? 'primary' : 'border'}
                          bg={isSelected ? 'muted' : 'transparent'}
                          aria-pressed={isSelected}
                          aria-label={item.label}
                          disabled={batch.isPlanning}
                          onClick={() => batch.setSelected([item], !isSelected)}
                        >
                          <BatchPreview item={item} />
                          <Text
                            fontSize="xs"
                            fontFamily={getCharacterFont(item.label, 'glyph')}
                            truncate
                          >
                            {item.label}
                          </Text>
                        </Button>
                      )
                    }}
                  />
                </Box>
              ) : (
                <Text fontSize="sm" color="mutedForeground">
                  {batch.isPlanning
                    ? t('partBatch.planning')
                    : batch.hasFailed
                      ? null
                      : t('partBatch.empty')}
                </Text>
              )}
            </Dialog.Body>
            <Dialog.Footer gap={3} flexWrap="wrap">
              <Text fontSize="xs" color="mutedForeground" me="auto">
                {t('partBatch.legend')}
              </Text>
              <Button
                disabled={batch.selected.length === 0 || batch.isPlanning}
                loading={isApplying}
                onClick={() => void apply()}
              >
                {t('partBatch.apply', { count: batch.selected.length })}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
