import { Button, Flex, HStack, IconButton } from '@chakra-ui/react'
import {
  ControlSlider,
  MultiWindow,
  NavArrowLeft,
  Puzzle,
  Redo,
  TextSquare,
  Undo,
} from 'iconoir-react'
import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { ProjectBar } from '@/features/common/projectControl/ProjectBar'
import { useReturnToOverview } from '@/features/editor/leftPanel/hooks/useReturnToOverview'
import { useWeightOffer } from '@/features/editor/partWeight/partWeightContext'
import { useCanvasCommands } from '@/features/editor/windows/canvasCommands'
import {
  PHONE_BAR_HEIGHT,
  PHONE_NAV_HEIGHT,
} from '@/features/editor/windows/freeArea'
import { GlyphSteps } from '@/features/editor/windows/GlyphSteps'
import { usePartsLabel } from '@/features/editor/windows/usePartsLabel'
import { OPENER } from '@/features/editor/windows/opener'
import {
  leaveSheets,
  showSheet,
  toggleParts,
  useWindowStore,
  type Sheet,
} from '@/features/editor/windows/windowStore'
import { useTemporalStore } from '@/store'

type Icon = ComponentType<{ width: number; height: number }>

function BarButton({
  icon: Icon,
  label,
  isDisabled,
  onClick,
}: {
  icon: Icon
  label: string
  isDisabled?: boolean
  onClick: () => void
}) {
  return (
    <IconButton
      boxSize={11}
      variant="ghost"
      flexShrink={0}
      aria-label={label}
      title={label}
      disabled={isDisabled}
      onClick={onClick}
    >
      <Icon width={20} height={20} aria-hidden="true" />
    </IconButton>
  )
}

export function PhoneBar() {
  const { t } = useTranslation()
  const { undo, redo, canStepHistory } = useCanvasCommands()
  const canUndo = useTemporalStore((state) => state.pastStates.length > 0)
  const canRedo = useTemporalStore((state) => state.futureStates.length > 0)
  return (
    <Flex
      as="nav"
      aria-label={t('editor.windows.characters')}
      position="absolute"
      top={0}
      left={0}
      right={0}
      zIndex={10}
      h={`${PHONE_BAR_HEIGHT}px`}
      px={1}
      align="center"
      justify="space-between"
      bg="card"
      color="foreground"
      borderBottomWidth="1px"
      borderColor="controlBorder"
    >
      <HStack gap={0} minW={0}>
        <BarButton
          icon={NavArrowLeft}
          label={t('editor.windows.allGlyphs')}
          onClick={useReturnToOverview()}
        />
        <GlyphSteps isCompact />
      </HStack>
      <HStack gap={0} flexShrink={0}>
        <BarButton
          icon={Undo}
          label={t('editor.tools.undo')}
          isDisabled={!canUndo || !canStepHistory}
          onClick={undo}
        />
        <BarButton
          icon={Redo}
          label={t('editor.tools.redo')}
          isDisabled={!canRedo || !canStepHistory}
          onClick={redo}
        />
        <ProjectBar isCompact />
      </HStack>
    </Flex>
  )
}

function NavButton({
  icon: Icon,
  label,
  isOpen,
  needsAttention = false,
  opener,
  onClick,
}: {
  icon: Icon
  label: string
  isOpen: boolean
  needsAttention?: boolean
  opener?: string
  onClick: () => void
}) {
  const isMarked = isOpen || needsAttention
  return (
    <Button
      {...(opener ? { [OPENER]: opener } : {})}
      flex="1"
      minW={0}
      h="52px"
      px={1}
      gap={0.5}
      flexDirection="column"
      fontSize="11px"
      lineHeight={1.2}
      variant={isOpen ? 'solid' : 'ghost'}
      color={isMarked && !isOpen ? 'warningText' : undefined}
      _expanded={{ bg: 'primary' }}
      aria-expanded={isOpen}
      onClick={onClick}
    >
      <Icon width={20} height={20} aria-hidden="true" />
      {label}
    </Button>
  )
}

export function PhoneNav() {
  const { t } = useTranslation()
  const partsLabel = usePartsLabel()
  const sheet = useWindowStore((state) => state.sheet)
  const isPartsOpen = useWindowStore((state) => state.parts.isOpen)
  const missing = useWindowStore((state) => state.missing.length)
  const offer = useWeightOffer()
  const button = (
    name: Sheet,
    icon: Icon,
    label: string,
    opener: string,
    needsAttention = false
  ) => (
    <NavButton
      needsAttention={needsAttention}
      icon={icon}
      label={label}
      isOpen={sheet === name}
      opener={opener}
      onClick={() => (sheet === name ? leaveSheets() : showSheet(name))}
    />
  )
  return (
    <HStack
      as="nav"
      aria-label={t('editor.windows.sheets')}
      position="absolute"
      left={0}
      right={0}
      bottom={0}
      zIndex={11}
      h={`${PHONE_NAV_HEIGHT}px`}
      px={1.5}
      gap={1}
      bg="card"
      color="foreground"
      borderTopWidth="1px"
      borderColor="controlBorder"
    >
      <NavButton
        icon={Puzzle}
        label={
          missing > 0
            ? `${partsLabel} ${t('editor.parts.missing', { count: missing })}`
            : partsLabel
        }
        isOpen={isPartsOpen}
        needsAttention={missing > 0}
        opener="parts"
        onClick={toggleParts}
      />
      {button('compare', MultiWindow, t('editor.dock.title'), 'compare')}
      {button(
        'selection',
        ControlSlider,
        offer
          ? t(`editor.partWeightOff.${offer.isThin ? 'thin' : 'thick'}`)
          : t('editor.windows.adjust'),
        'selection',
        offer !== null
      )}
      {button('glyph', TextSquare, t('editor.windows.glyph'), 'glyph')}
    </HStack>
  )
}
