import { Box, Button, Heading, HStack, Stack, Text } from '@chakra-ui/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGlyphLayer } from '@/domain'
import { toaster } from '@/components/ui/toaster'
import { Tooltip } from '@/components/ui/tooltip'
import { describeCurveEdit } from '@/features/common/curves/curveMessages'
import {
  hasCurveSelection,
  type CurveCommand,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

interface CurveToolsCardProps {
  glyphIds: string[]
  // Given in the editor, where the tools can work on a part of the glyph.
  selection?: CurveSelection
  isReadOnly?: boolean
  onLoadGlyphs?: (glyphIds: string[]) => Promise<void>
}

export function CurveToolsCard({
  glyphIds,
  selection,
  isReadOnly = false,
  onLoadGlyphs,
}: CurveToolsCardProps) {
  const { t } = useTranslation()
  const editCurves = useStore((state) => state.editCurves)
  const [running, setRunning] = useState<CurveCommand | null>(null)
  const isRunningRef = useRef(false)
  const isAllLocked = useStore(({ fontData }) => {
    const locked = selection?.lockedPathIds
    return (
      Boolean(locked?.size) &&
      glyphIds.every((id) =>
        getGlyphLayer(fontData?.glyphs[id], null)?.paths.every((path) =>
          locked!.has(path.id)
        )
      )
    )
  })
  const hasSelection = Boolean(selection && hasCurveSelection(selection))
  const commands: CurveCommand[] = selection
    ? ['extremes', 'clean', 'balance']
    : ['extremes', 'clean']

  const run = async (command: CurveCommand) => {
    if (isRunningRef.current) {
      return
    }
    isRunningRef.current = true
    setRunning(command)
    try {
      await onLoadGlyphs?.(glyphIds)
      // The work blocks the page, so the busy state must be drawn before it.
      await yieldToPage()
      const result = editCurves(glyphIds, command, selection)
      toaster.create({
        ...describeCurveEdit(t, command, result, !selection),
        duration: 3200,
        closable: true,
      })
    } catch (error) {
      console.warn('Editing curves failed.', error)
      toaster.create({
        title: t('curves.failed'),
        type: 'error',
        duration: 4200,
        closable: true,
      })
    } finally {
      // Clicks made during the work arrive only now, and must find it busy.
      await yieldToPage()
      isRunningRef.current = false
      setRunning(null)
    }
  }

  return (
    <Box p={4} bg="card" borderRadius="sm">
      <HStack justify="space-between" mb={3}>
        <Heading size="sm" color="foreground">
          {t('curves.title')}
        </Heading>
        <Text fontSize="xs" color="mutedForeground">
          {selection
            ? t(
                hasSelection
                  ? 'curves.scopeSelection'
                  : selection.lockedPathIds?.size
                    ? 'curves.scopeUnlocked'
                    : 'curves.scopeGlyph'
              )
            : t('fontOverview.selection.selectedGlyphs', {
                count: glyphIds.length,
              })}
        </Text>
      </HStack>
      <Stack gap={2}>
        {commands.map((command) => (
          <Tooltip
            key={command}
            content={t(`curves.${command}Hint`)}
            positioning={{ placement: 'left' }}
          >
            <Button
              size="sm"
              variant="outline"
              w="100%"
              loading={running === command}
              disabled={
                isReadOnly ||
                isAllLocked ||
                running !== null ||
                (command === 'balance' && !hasSelection)
              }
              onClick={() => void run(command)}
            >
              {t(`curves.${command}`)}
            </Button>
          </Tooltip>
        ))}
      </Stack>
    </Box>
  )
}
