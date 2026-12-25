import { Button, HStack, Spinner, Text, VStack } from '@chakra-ui/react'
import { Check } from 'iconoir-react'
import { useLayoutEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useWholeCharacter } from '@/features/editor/leftPanel/hooks/useWholeCharacter'
import { RowButton } from '@/features/editor/windows/FoldedRow'
import { useWindowStore } from '@/features/editor/windows/windowStore'
import type { WholeCharacter } from '@/lib/components/wholeCharacter'
import { useStore } from '@/store'

// Null while the parts are shown instead.
export type WholeShown = 'searching' | 'suggestion' | null

interface WholeCharacterSectionProps {
  glyphId: string | null
  isWanted: boolean
  onChange?: (shown: WholeShown) => void
  // The way to put them in one by one, for all that this cannot do.
  children: ReactNode
}

// To be mounted anew for each character, so that nothing of the last one stays.
export function WholeCharacterSection({
  glyphId,
  isWanted,
  onChange,
  children,
}: WholeCharacterSectionProps) {
  const { t } = useTranslation()
  const { isSearching, whole, isTaken, take, putIn } = useWholeCharacter(
    glyphId,
    isWanted
  )
  const shown = isSearching ? 'searching' : isTaken ? 'suggestion' : null
  useLayoutEffect(() => {
    onChange?.(shown)
    return () => onChange?.(null)
  }, [onChange, shown])

  if (isSearching) {
    return (
      <HStack gap={2}>
        <Spinner size="sm" color="primary" />
        <Text fontSize="sm" color="mutedForeground">
          {t('editor.analyzing')}
        </Text>
      </HStack>
    )
  }
  if (!whole || !isTaken) {
    return (
      <>
        {whole ? (
          <RowButton
            label={t('editor.whole.title')}
            onClick={() => take(true)}
          />
        ) : null}
        {children}
      </>
    )
  }
  return (
    <>
      <WholeSuggestion whole={whole} onPutIn={putIn} />
      <RowButton
        label={t('editor.whole.byParts')}
        onClick={() => take(false)}
      />
    </>
  )
}

function WholeSuggestion({
  whole: { layers },
  onPutIn,
}: {
  whole: WholeCharacter
  onPutIn: () => void
}) {
  const { t } = useTranslation()
  const closesByItself = useWindowStore((state) => !state.parts.isByHand)
  const sources = useStore((state) => state.fontData?.sources)
  const [open, ...others] = layers
  const taken = new Set(open!.parts.map(({ from }) => from))

  return (
    <VStack align="stretch" gap={2}>
      <Text fontSize="xs" color="mutedForeground">
        {t('editor.whole.ready', {
          sources: [...taken].join(t('masters.separator')),
        })}
      </Text>
      <Button
        size="md"
        h={{ base: 11, lg: 9 }}
        flexShrink={0}
        bg="foreground"
        color="background"
        _hover={{ bg: 'foreground', color: 'background', opacity: 0.88 }}
        _active={{ bg: 'foreground', color: 'background' }}
        onClick={onPutIn}
      >
        <Check width={16} height={16} aria-hidden="true" />
        {t('editor.whole.putIn')}
      </Button>
      {others.length > 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.whole.otherMasters', {
            names: others
              .map(({ masterId }) => sources?.[masterId]?.name ?? masterId)
              .join(t('masters.separator')),
          })}
        </Text>
      ) : null}
      {closesByItself ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.whole.thenDone')}
        </Text>
      ) : null}
    </VStack>
  )
}
