import { Button, HStack, Text } from '@chakra-ui/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  setFinished,
  useUnfinished,
  useUnfinishedStore,
} from '@/features/common/unfinished/unfinishedStore'
import {
  CopyMasterButton,
  CopyMasterHint,
} from '@/features/common/unfinished/CopyMasterButton'
import { useLackLabel } from '@/features/common/unfinished/useLackLabel'
import { getGlyphMasterLayerForSource } from '@/font/designspaceLocation'
import { useStore } from '@/store'

function Notice({
  text,
  isMarked = false,
  hint,
  children,
}: {
  text: string
  hint?: ReactNode
  isMarked?: boolean
  children: ReactNode
}) {
  return (
    <HStack
      wrap="wrap"
      gap={2}
      borderRadius="sm"
      px={2}
      py={isMarked ? 2 : 0}
      bg={isMarked ? 'muted' : undefined}
      color={isMarked ? undefined : 'mutedForeground'}
      role="status"
    >
      <Text fontSize="xs" flex="1 0 auto" maxW="100%">
        {text}
      </Text>
      {hint}
      <HStack gap={2} ml="auto">
        {children}
      </HStack>
    </HStack>
  )
}

export function FinishedButton({ glyphIds }: { glyphIds: string[] }) {
  const { t } = useTranslation()
  return (
    <Button
      size="xs"
      variant="outline"
      title={t('unfinished.settleHint')}
      onClick={() => setFinished(glyphIds, true)}
    >
      {t('unfinished.settle')}
    </Button>
  )
}

export function UnfinishedNotice({ glyphIds }: { glyphIds: string[] }) {
  const { t } = useTranslation()
  const describe = useLackLabel()
  const unfinished = useUnfinished()
  const ids = glyphIds.filter((id) => unfinished.has(id))
  const [onlyId] = glyphIds
  const isSettled = useUnfinishedStore((state) => {
    const glyph = glyphIds.length === 1 ? state.glyphs[onlyId!] : undefined
    return Boolean(glyph?.isFinished && glyph.lacks?.length)
  })
  // No master is chosen until someone does, and then the layer tells.
  const activeMasterId = useStore((state) => state.activeMasterId)
  const glyph = useStore((state) => state.fontData?.glyphs[onlyId ?? ''])
  const activeLayerId = glyph?.activeLayerId
  const isEditor = useStore((state) => state.workspaceView === 'editor')
  const setActiveMasterId = useStore((state) => state.setActiveMasterId)

  if (isSettled) {
    return (
      <Notice text={t('unfinished.settled')}>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setFinished(glyphIds, false)}
        >
          {t('unfinished.undoSettle')}
        </Button>
      </Notice>
    )
  }
  if (ids.length === 0) return null
  if (glyphIds.length > 1) {
    return (
      <Notice isMarked text={t('unfinished.count', { count: ids.length })}>
        <FinishedButton glyphIds={ids} />
      </Notice>
    )
  }
  const lacks = unfinished.get(onlyId!)!
  const here = lacks.find(({ layerId, masterId }) =>
    activeMasterId ? masterId === activeMasterId : layerId === activeLayerId
  )
  const { masterId } = here ?? lacks[0]!
  // There is nothing to draw in until the character has a layer for it.
  const isToBeCopied =
    isEditor &&
    Boolean(masterId && glyph?.layers) &&
    !getGlyphMasterLayerForSource(glyph, masterId)
  return (
    <Notice
      isMarked
      text={describe(lacks)}
      hint={
        isToBeCopied && <CopyMasterHint glyph={glyph!} masterId={masterId!} />
      }
    >
      {isToBeCopied ? (
        <CopyMasterButton glyph={glyph!} masterId={masterId!} />
      ) : masterId && !here ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => setActiveMasterId(masterId)}
        >
          {t('unfinished.showMaster')}
        </Button>
      ) : null}
      <FinishedButton glyphIds={ids} />
    </Notice>
  )
}
