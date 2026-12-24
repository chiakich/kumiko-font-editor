import { Box, Flex, HStack, Text } from '@chakra-ui/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CompareOptions } from '@/features/editor/compare/CompareOptions'
import {
  closeComparison,
  openComparison,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import type { Comparison } from '@/features/editor/compare/useComparison'
import { ProofCard } from '@/features/editor/proof/ProofCard'
import { proofOpened } from '@/features/editor/proof/proofOpened'
import { TracingSwitch } from '@/features/editor/tracingImage/TracingSwitch'
import { shareDockHeight } from '@/features/editor/windows/dockHeight'
import { DockSwitch } from '@/features/editor/windows/DockSwitch'
import { EDGE, WINDOW_TOP } from '@/features/editor/windows/freeArea'
import { ReferenceFontSwitch } from '@/features/editor/windows/ReferenceFontSwitch'
import { WindowFrame } from '@/features/editor/windows/WindowFrame'
import { useIsWide } from '@/features/editor/windows/windowSize'
import {
  leaveSheets,
  useWindowStore,
} from '@/features/editor/windows/windowStore'

const PARTS_ROOM = 200

function OptionCard({ children }: { children: ReactNode }) {
  return (
    <Box
      flexShrink={0}
      w="340px"
      maxW="100%"
      px={3}
      py={2}
      bg="card"
      color="foreground"
      border="1px solid"
      borderColor="controlBorder"
      borderRadius="lg"
      boxShadow="med"
    >
      {children}
    </Box>
  )
}

function Switches({ glyphId }: { glyphId: string | null }) {
  const { t } = useTranslation()
  const isComparing = useCompareStore((state) => state.isOpen)
  const isProofOpen = proofOpened.useFlag()
  return (
    <>
      <DockSwitch
        label={t('editor.compare.title')}
        hint={t('editor.compare.startHint')}
        isOn={isComparing}
        onClick={isComparing ? closeComparison : openComparison}
      />
      <DockSwitch
        label={t('editor.proof.title')}
        hint={t('editor.proof.hint')}
        isOn={isProofOpen}
        onClick={() => proofOpened.set(!isProofOpen)}
      />
      <ReferenceFontSwitch glyphId={glyphId} />
      <TracingSwitch />
    </>
  )
}

// What is looked at together with the character.
export function CompareDock({
  editedGlyphId,
  comparison,
}: {
  editedGlyphId: string | null
  comparison: Comparison
}) {
  const { t } = useTranslation()
  const isWide = useIsWide()
  const isShown = useWindowStore((state) => state.sheet === 'compare')
  const isComparing = useCompareStore((state) => state.isOpen)
  const isProofOpen = proofOpened.useFlag()
  const label = t('editor.dock.title')

  if (!isWide) {
    return (
      <WindowFrame
        name="compare"
        label={label}
        side="left"
        isShown={isShown}
        onClose={leaveSheets}
      >
        <Flex direction="column" gap={3} px={4} pb={4}>
          <HStack gap={1.5} flexWrap="wrap">
            <Switches glyphId={editedGlyphId} />
          </HStack>
          <CompareOptions
            editedGlyphId={editedGlyphId}
            comparison={comparison}
          />
          {isShown && isProofOpen ? <ProofCard /> : null}
        </Flex>
      </WindowFrame>
    )
  }

  return (
    <Flex
      ref={shareDockHeight}
      position="absolute"
      left={`${EDGE}px`}
      bottom={`${EDGE}px`}
      zIndex={10}
      direction="column"
      gap={2}
      maxH={`calc(100% - ${WINDOW_TOP + PARTS_ROOM + 2 * EDGE}px)`}
      pointerEvents="none"
      css={{ '& > *': { pointerEvents: 'auto' } }}
    >
      <Flex
        direction="column"
        gap={2}
        minH={0}
        overflowY="auto"
        // Room for the shadows, which would be cut off.
        m={-4}
        p={4}
        mb={-2}
        pb={2}
        pointerEvents="none!"
        css={{ '& > *': { pointerEvents: 'auto' } }}
        hidden={!isComparing && !isProofOpen}
      >
        {isComparing && editedGlyphId ? (
          <OptionCard>
            <CompareOptions
              editedGlyphId={editedGlyphId}
              comparison={comparison}
            />
          </OptionCard>
        ) : null}
        {isProofOpen ? (
          <OptionCard>
            <ProofCard />
          </OptionCard>
        ) : null}
      </Flex>
      <HStack
        role="group"
        aria-label={label}
        alignSelf="flex-start"
        flexShrink={0}
        gap={0.5}
        h="46px"
        pl={1}
        pr={1}
        bg="card"
        color="foreground"
        border="1px solid"
        borderColor="controlBorder"
        borderRadius="lg"
        boxShadow="med"
      >
        <Text
          fontSize="xs"
          color="mutedForeground"
          ml={2}
          mr={1}
          display="none"
          css={{ '@media (min-width: 1400px)': { display: 'block' } }}
          aria-hidden="true"
        >
          {label}
        </Text>
        <Switches glyphId={editedGlyphId} />
      </HStack>
    </Flex>
  )
}
