import { Box, Button, HStack, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getCharacterFont } from '@/design/typography'
import {
  fontFileKindFor,
  glyphCharacter,
} from '@/features/common/glyphInspector/utils/changeReceipt'
import { choiceForConflict } from '@/features/common/glyphInspector/utils/syncConflicts'
import type { SyncConflict, SyncConflictResolution } from '@/lib/github/sync'
import { useStore } from '@/store'

// Every glyph can conflict, and that many nodes at once freeze the tab.
const CONFLICTS_PER_STEP = 50

interface SyncConflictListProps {
  conflicts: SyncConflict[]
  resolutions: Record<string, SyncConflictResolution>
  isApplying: boolean
  onResolutionChange: (
    conflict: SyncConflict,
    resolution: SyncConflictResolution
  ) => void
  onResolveAll: (resolution: SyncConflictResolution) => void
}

function ConflictName({ name }: { name: string }) {
  const character = useStore((state) =>
    glyphCharacter(name, state.fontData?.glyphs)
  )

  return (
    <HStack gap={2} minWidth={0}>
      {character ? (
        <Text
          fontFamily={getCharacterFont(character, 'glyph')}
          fontSize="xl"
          lineHeight={1.2}
          flexShrink={0}
        >
          {character}
        </Text>
      ) : null}
      <Text
        fontSize={character ? 'xs' : 'sm'}
        color={character ? 'mutedForeground' : undefined}
        lineClamp={1}
        wordBreak="break-all"
        title={name}
      >
        {name}
      </Text>
    </HStack>
  )
}

function ConflictFileName({ paths }: { paths: string[] }) {
  const { t } = useTranslation()
  const path = paths[0]!
  const kind = fontFileKindFor(path.slice(path.lastIndexOf('/') + 1))

  return (
    <Stack gap={0} minWidth={0}>
      <Text fontSize="sm" fontWeight="medium">
        {kind ? t(`gitFlow.receipt.fontFile.${kind}`) : path}
      </Text>
      {kind ? (
        <Text fontSize="xs" color="mutedForeground" wordBreak="break-all">
          {paths.join(t('glyphInspector.syncConflict.separator'))}
        </Text>
      ) : null}
    </Stack>
  )
}

const useConflictSummary = (conflict: SyncConflict) => {
  const { t } = useTranslation()
  const { here, upstream, masters, glyphNames } = conflict
  const isPlain = here === 'changed' && upstream === 'changed'
  const describe = (
    side: 'here' | 'upstream',
    kind: SyncConflict['here'],
    names: string[],
    otherName: string | undefined
  ) => {
    if (kind === 'renamed') {
      return t(`glyphInspector.syncConflict.${side}.renamed`, {
        name: otherName,
      })
    }
    if (kind === 'deleted') {
      return t(
        `glyphInspector.syncConflict.${side}.${glyphNames.length > 0 ? 'deleted' : 'removedFile'}`
      )
    }
    if (names.length > 0) {
      return t(`glyphInspector.syncConflict.${side}.changedMasters`, {
        masters: names.join(t('glyphInspector.syncConflict.separator')),
      })
    }
    return isPlain ? null : t(`glyphInspector.syncConflict.${side}.changed`)
  }
  return [
    describe(
      'here',
      here,
      masters.filter((item) => item.isChangedHere).map(({ name }) => name),
      conflict.formerName
    ),
    describe(
      'upstream',
      upstream,
      masters.filter((item) => item.isChangedUpstream).map(({ name }) => name),
      conflict.upstreamName
    ),
    conflict.mayBeCalled
      ? t('glyphInspector.syncConflict.mayBeCalled', {
          name: conflict.mayBeCalled,
        })
      : null,
    conflict.isPartial ? t('glyphInspector.syncConflict.partialHint') : null,
  ].filter((line) => line !== null)
}

function ConflictRow({
  conflict,
  resolution,
  isApplying,
  onResolutionChange,
}: {
  conflict: SyncConflict
  resolution: SyncConflictResolution | undefined
  isApplying: boolean
  onResolutionChange: SyncConflictListProps['onResolutionChange']
}) {
  const { t } = useTranslation()
  const summary = useConflictSummary(conflict)
  const isGlyph = conflict.glyphNames.length > 0
  const breaking = conflict.breaksInterpolation ?? []
  const choices = [
    {
      value: 'keepLocal',
      label:
        isGlyph && conflict.here === 'deleted'
          ? t('glyphInspector.syncConflict.keepDeleted')
          : t('glyphInspector.syncKeepLocal'),
    },
    {
      value: 'takeRemote',
      label:
        isGlyph && conflict.upstream === 'deleted'
          ? t('glyphInspector.syncConflict.deleteToo')
          : t('glyphInspector.syncTakeRemote'),
    },
  ] as const

  return (
    <HStack
      role="group"
      aria-label={conflict.glyphNames.join(', ') || conflict.paths[0]}
      justify="space-between"
      gap={2}
      rowGap={2}
      py={2}
      wrap="wrap"
      borderTopWidth={1}
    >
      <Stack gap={0.5} minWidth={0} flex="1 1 180px">
        {isGlyph ? (
          <HStack gap={3} wrap="wrap">
            {conflict.glyphNames.map((name) => (
              <ConflictName key={name} name={name} />
            ))}
          </HStack>
        ) : (
          <ConflictFileName paths={conflict.paths} />
        )}
        {summary.map((line) => (
          <Text key={line} fontSize="xs" color="mutedForeground">
            {line}
          </Text>
        ))}
        {breaking.length > 0 ? (
          <Text fontSize="xs" color="warningText">
            {t(
              `glyphInspector.syncConflict.breaksInterpolation.${breaking.length > 1 ? 'both' : breaking[0]}`
            )}
          </Text>
        ) : null}
      </Stack>
      <HStack gap={1.5} flex={{ base: '1 1 200px', md: '0 0 auto' }}>
        {choices.map(({ value, label }) => (
          <Button
            key={value}
            size="xs"
            flexGrow={1}
            variant={resolution === value ? 'solid' : 'outline'}
            aria-pressed={resolution === value}
            disabled={isApplying}
            onClick={() => onResolutionChange(conflict, value)}
          >
            {label}
          </Button>
        ))}
      </HStack>
    </HStack>
  )
}

export function SyncConflictList({
  conflicts,
  resolutions,
  isApplying,
  onResolutionChange,
  onResolveAll,
}: SyncConflictListProps) {
  const { t } = useTranslation()
  const [listedCount, setListedCount] = useState(CONFLICTS_PER_STEP)
  const listed = conflicts.slice(0, listedCount)

  return (
    <Stack gap={2}>
      <Text fontSize="sm" fontWeight="medium" color="warningText">
        {t('glyphInspector.syncConflicts', { count: conflicts.length })}
      </Text>
      {conflicts.length > 1 ? (
        <HStack gap={2} wrap="wrap">
          <Button
            size="xs"
            variant="outline"
            disabled={isApplying}
            onClick={() => onResolveAll('keepLocal')}
          >
            {t('glyphInspector.syncKeepAllLocal')}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={isApplying}
            onClick={() => onResolveAll('takeRemote')}
          >
            {t('glyphInspector.syncTakeAllRemote')}
          </Button>
        </HStack>
      ) : null}
      <Box>
        {listed.map((conflict) => (
          <ConflictRow
            key={conflict.key}
            conflict={conflict}
            resolution={choiceForConflict(conflict, resolutions)}
            isApplying={isApplying}
            onResolutionChange={onResolutionChange}
          />
        ))}
      </Box>
      {conflicts.length > listed.length ? (
        <HStack gap={2} wrap="wrap" justify="space-between">
          <Text fontSize="xs" color="mutedForeground">
            {t('glyphInspector.syncConflictsTruncated', {
              shown: listed.length,
              count: conflicts.length,
            })}
          </Text>
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              setListedCount((current) => current + CONFLICTS_PER_STEP)
            }
          >
            {t('glyphInspector.syncConflict.showMore')}
          </Button>
        </HStack>
      ) : null}
    </Stack>
  )
}
