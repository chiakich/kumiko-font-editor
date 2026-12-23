import {
  Box,
  Button,
  Grid,
  HStack,
  IconButton,
  Input,
  Stack,
  Text,
} from '@chakra-ui/react'
import { Lock, LockSlash, Trash } from 'iconoir-react'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import {
  getGuidelineDirection,
  type GlyphGuideline,
  type GuidelineScope,
} from '@/domain'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useStore } from '@/store'
import type { GuidelineChanges } from '@/store/types'

const roundForLabel = (value: number) => Math.round(value * 100) / 100

const describePlace = ({ x, y, angle }: GlyphGuideline) =>
  ({
    horizontal: `Y ${roundForLabel(y)}`,
    vertical: `X ${roundForLabel(x)}`,
    angled: `${roundForLabel(angle)}°`,
  })[getGuidelineDirection(angle)]

function GuidelineField({
  label,
  value,
  isNumber = false,
  onCommit,
}: {
  label: string
  value: string
  isNumber?: boolean
  onCommit: (value: string) => void
}) {
  // What was typed and not saved yet.
  const draft = useRef<{ typed: string; value: string } | null>(null)
  const commit = useStableCallback(() => {
    const saved = draft.current
    draft.current = null
    // A drag or undo since then is newer than what was typed.
    if (saved && saved.value === value && saved.typed !== value) {
      onCommit(saved.typed)
    }
  })
  // A click on the canvas closes the fields without a blur.
  useEffect(() => commit, [commit])

  return (
    <Box minW={0}>
      <Text fontSize="xs" color="mutedForeground" mb={1} fontFamily="mono">
        {label}
      </Text>
      <Input
        key={value}
        size="sm"
        aria-label={label}
        type={isNumber ? 'number' : 'text'}
        step={isNumber ? 'any' : undefined}
        defaultValue={value}
        onChange={(event) => {
          draft.current = { typed: event.target.value, value }
        }}
        onBlur={(event) => {
          commit()
          if (isNumber && event.target.value.trim() === '') {
            event.target.value = value
          }
        }}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            draft.current = null
            event.currentTarget.value = value
            event.currentTarget.blur()
          }
        }}
      />
    </Box>
  )
}

interface GuidelineRowProps {
  glyphId: string
  scope: GuidelineScope
  ownerId: string
  guide: GlyphGuideline
  isReadOnly: boolean
  isSelected: boolean
}

export function GuidelineRow({
  glyphId,
  scope,
  ownerId,
  guide,
  isReadOnly,
  isSelected,
}: GuidelineRowProps) {
  const { t } = useTranslation()
  const selectGuideline = useStore((state) => state.selectGuideline)
  const updateGuideline = useStore((state) => state.updateGuideline)
  const deleteGuideline = useStore((state) => state.deleteGuideline)
  const toggleGuidelineScope = useStore((state) => state.toggleGuidelineScope)
  const ref = { scope, id: guide.id, ownerId }
  const place = describePlace(guide)
  const direction = getGuidelineDirection(guide.angle)
  const isLocked = Boolean(guide.locked)

  const update = (changes: GuidelineChanges) =>
    updateGuideline(glyphId, ref, changes)
  const commitNumber = (field: 'x' | 'y' | 'angle') => (typed: string) => {
    const value = Number(typed)
    if (typed.trim() !== '' && Number.isFinite(value)) {
      update({ [field]: value })
    }
  }
  const lockLabel = t(
    isLocked ? 'editor.unlockGuideline' : 'editor.lockGuideline'
  )

  return (
    <Box
      borderRadius="sm"
      bg={isSelected ? 'blackAlpha.100' : 'transparent'}
      data-guideline={`${scope}:${guide.id}`}
      data-selected={isSelected || undefined}
    >
      <HStack gap={2} pl={2} minH={8}>
        <HStack flex="1" minW={0} gap={2} textAlign="left" asChild>
          <button
            type="button"
            disabled={isReadOnly}
            aria-expanded={isSelected}
            onClick={() =>
              selectGuideline(isSelected ? null : { ...ref, glyphId })
            }
          >
            <Box
              flexShrink={0}
              w="12px"
              h="2px"
              bg={scope === 'font' ? '#E5484D' : '#8B5CF6'}
              transform={`rotate(${-guide.angle}deg)`}
            />
            <Text fontSize="sm" color="foreground" lineClamp={1}>
              {guide.name || place}
            </Text>
            {guide.name ? (
              <Text
                flexShrink={0}
                fontSize="xs"
                color="mutedForeground"
                fontFamily="mono"
              >
                {place}
              </Text>
            ) : null}
          </button>
        </HStack>
        <HStack gap={0} flexShrink={0}>
          <Tooltip content={lockLabel}>
            <IconButton
              size="xs"
              variant="ghost"
              disabled={isReadOnly}
              aria-label={lockLabel}
              aria-pressed={isLocked}
              color={isLocked ? 'foreground' : 'mutedForeground'}
              onClick={() => update({ locked: !isLocked })}
            >
              {isLocked ? (
                <Lock width={14} height={14} />
              ) : (
                <LockSlash width={14} height={14} />
              )}
            </IconButton>
          </Tooltip>
          <Tooltip content={t('editor.deleteGuideline')}>
            <IconButton
              size="xs"
              variant="ghost"
              disabled={isReadOnly}
              aria-label={t('editor.deleteGuideline')}
              color="mutedForeground"
              onClick={() => deleteGuideline(glyphId, ref)}
            >
              <Trash width={14} height={14} />
            </IconButton>
          </Tooltip>
        </HStack>
      </HStack>
      {isSelected ? (
        <Stack gap={2} px={2} pb={2}>
          <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap={2}>
            {direction === 'horizontal' ? null : (
              <GuidelineField
                label="X"
                isNumber
                value={String(guide.x)}
                onCommit={commitNumber('x')}
              />
            )}
            {direction === 'vertical' ? null : (
              <GuidelineField
                label="Y"
                isNumber
                value={String(guide.y)}
                onCommit={commitNumber('y')}
              />
            )}
            <GuidelineField
              label={t('editor.guidelineAngle')}
              isNumber
              value={String(guide.angle)}
              onCommit={commitNumber('angle')}
            />
          </Grid>
          <GuidelineField
            label={t('editor.name')}
            value={guide.name ?? ''}
            onCommit={(name) => update({ name: name.trim() || undefined })}
          />
          <Button
            size="xs"
            variant="outline"
            onClick={() => toggleGuidelineScope(glyphId, ref)}
          >
            {t(
              scope === 'font'
                ? 'editor.guidelineToGlyph'
                : 'editor.guidelineToFont'
            )}
          </Button>
        </Stack>
      ) : null}
    </Box>
  )
}
