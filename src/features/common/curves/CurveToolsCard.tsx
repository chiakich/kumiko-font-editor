import { Button, Stack, Text } from '@chakra-ui/react'
import { Section } from '@/features/common/section/Section'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGlyphLayer } from '@/domain'
import { toaster } from '@/components/ui/toaster'
import { Tooltip } from '@/components/ui/tooltip'
import { describeCurveEdit } from '@/features/common/curves/curveMessages'
import { SimplifyPanel } from '@/features/common/curves/simplify/SimplifyPanel'
import { simplifyGlyphs } from '@/features/common/curves/simplify/simplifyGlyphs'
import { useSimplify } from '@/features/common/curves/simplify/useSimplify'
import {
  hasCurveSelection,
  type CurveCommand,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'

type Command = CurveCommand | 'simplify'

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
  const applyOutlineEdits = useStore((state) => state.applyOutlineEdits)
  const [running, setRunning] = useState<Command | null>(null)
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
  const commands: Command[] = selection
    ? ['extremes', 'clean', 'simplify', 'balance']
    : ['extremes', 'clean', 'simplify']
  const simplifier = useSimplify(
    selection && !isReadOnly ? (glyphIds[0] ?? null) : null,
    selection
  )
  const { session } = simplifier
  const simplifyRef = useRef<HTMLButtonElement>(null)
  const isOpen = session !== null
  const wasOpenRef = useRef(false)
  useEffect(() => {
    // The keyboard goes on where it was.
    if (
      wasOpenRef.current &&
      !isOpen &&
      document.activeElement === document.body
    ) {
      simplifyRef.current?.focus({ preventScroll: true })
    }
    wasOpenRef.current = isOpen
  }, [isOpen])

  const say = (toast: { type: string; title: string; description?: string }) =>
    toaster.create({ ...toast, duration: 4200, closable: true })

  const simplifyBatch = async () => {
    const { fontData, activeMasterId, projectId } = useStore.getState()
    if (!fontData) return
    const { edits, counts } = await simplifyGlyphs(
      fontData,
      glyphIds,
      activeMasterId
    )
    if (useStore.getState().projectId !== projectId) return
    const changed = applyOutlineEdits(edits).length
    const missed = edits.length - changed
    const { before, after, otherLayers, failed, left } = counts
    say({
      type: missed + failed > 0 ? 'warning' : changed > 0 ? 'success' : 'info',
      title:
        changed > 0
          ? t('curves.reduce.done', { before, after })
          : t('curves.reduce.noneOfMany'),
      description: [
        changed > 0 && t('curves.glyphCount', { count: changed }),
        otherLayers > 0 && t('curves.otherLayers', { count: otherLayers }),
        left > 0 &&
          t(`curves.reduce.${changed > 0 ? 'left' : 'leftAll'}`, {
            count: left,
          }),
        missed > 0 && t('corners.changedMeanwhile', { count: missed }),
        failed > 0 && t('corners.failedGlyphs', { count: failed }),
      ]
        .filter(Boolean)
        .join(' '),
    })
  }

  const openSimplifier = () => {
    const refusal = simplifier.open()
    if (!refusal) return
    say({
      type: 'info',
      title: t('curves.reduce.none'),
      description:
        refusal === 'nothing'
          ? t('curves.reduce.noneDetail')
          : t(`curves.reduce.${refusal}`),
    })
  }

  const accept = () => {
    const result = simplifier.accept()
    if (!result) return
    say({ type: 'success', title: t('curves.reduce.done', { ...result }) })
  }

  const run = async (command: Command) => {
    if (isRunningRef.current) {
      return
    }
    isRunningRef.current = true
    setRunning(command)
    try {
      await onLoadGlyphs?.(glyphIds)
      // The work blocks the page, so the busy state must be drawn before it.
      await yieldToPage()
      if (command === 'simplify') {
        if (selection) openSimplifier()
        else await simplifyBatch()
        return
      }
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
    <Section
      title={t('curves.title')}
      aside={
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
      }
    >
      <Stack gap={2}>
        {session ? (
          <SimplifyPanel
            model={simplifier}
            session={session}
            onAccept={accept}
          />
        ) : null}
        {(session ? [] : commands).map((command) => (
          <Tooltip
            key={command}
            content={t(`curves.${command}Hint`)}
            positioning={{ placement: 'left' }}
          >
            <Button
              ref={command === 'simplify' ? simplifyRef : undefined}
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
    </Section>
  )
}
