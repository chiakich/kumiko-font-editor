import { Box, type BoxProps, Flex, HStack, Text } from '@chakra-ui/react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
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
import { CornerCard } from '@/features/editor/windows/CornerCard'
import { shareDockSize } from '@/features/editor/windows/dockSize'
import { DockSwitch } from '@/features/editor/windows/DockSwitch'
import {
  CARD_WIDTH,
  EDGE,
  WINDOW_TOP,
} from '@/features/editor/windows/freeArea'
import { ReferenceFontSwitch } from '@/features/editor/windows/ReferenceFontSwitch'
import { WindowFrame } from '@/features/editor/windows/WindowFrame'
import { useIsWide } from '@/features/editor/windows/windowSize'
import {
  leaveSheets,
  useWindowStore,
} from '@/features/editor/windows/windowStore'

const PARTS_ROOM = 200

function OptionCard({ children, ...props }: BoxProps) {
  return (
    <Box
      flexShrink={0}
      w={`${CARD_WIDTH}px`}
      maxW="100%"
      px={3}
      py={2}
      bg="card"
      color="foreground"
      border="1px solid"
      borderColor="controlBorder"
      borderRadius="lg"
      boxShadow="med"
      {...props}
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
export const CompareDock = memo(function CompareDock({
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
      ref={shareDockSize}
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
          <OptionCard
            w="fit-content"
            maxW={`${CARD_WIDTH}px`}
            pl={4}
            pr={1.5}
            py={1.5}
            borderRadius={BAR_RADIUS}
            css={ROUND_CONTROLS}
          >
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
      <CornerCard
        role="group"
        aria-label={label}
        position="static"
        alignSelf="flex-start"
        flexShrink={0}
      >
        <Text
          fontSize="xs"
          color="mutedForeground"
          ml={2.5}
          mr={1}
          display="none"
          css={{ '@media (min-width: 1400px)': { display: 'block' } }}
          aria-hidden="true"
        >
          {label}
        </Text>
        <Switches glyphId={editedGlyphId} />
      </CornerCard>
    </Flex>
  )
})
