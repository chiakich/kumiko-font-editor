import { Button, IconButton, Text } from '@chakra-ui/react'
import { Minus, Plus } from 'iconoir-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import { CornerCard } from '@/features/editor/windows/CornerCard'
import { EDGE } from '@/features/editor/windows/freeArea'
import { useIsWide } from '@/features/editor/windows/windowSize'
import { useStore } from '@/store'

export const ZoomBar = memo(function ZoomBar({
  onZoom,
  onFit,
}: {
  onZoom: (direction: 1 | -1) => void
  onFit: () => void
}) {
  const { t } = useTranslation()
  const percent = useStore((state) => Math.round(state.viewport.zoom * 100))
  if (!useIsWide()) return null
  const step = (direction: 1 | -1) => {
    const label = t(direction > 0 ? 'editor.zoom.in' : 'editor.zoom.out')
    const Icon = direction > 0 ? Plus : Minus
    return (
      <Tooltip content={`${label} (${direction > 0 ? '+' : '−'})`}>
        <IconButton
          size="sm"
          boxSize={8}
          variant="ghost"
          aria-label={label}
          onClick={() => onZoom(direction)}
        >
          <Icon width={16} height={16} aria-hidden="true" />
        </IconButton>
      </Tooltip>
    )
  }

  return (
    <CornerCard
      role="group"
      aria-label={t('editor.zoom.title')}
      right={`${EDGE}px`}
      bottom={`${EDGE}px`}
    >
      {step(-1)}
      <Text
        minW="42px"
        textAlign="center"
        fontSize="xs"
        fontVariantNumeric="tabular-nums"
        aria-label={t('editor.zoom.title')}
      >
        {percent}%
      </Text>
      {step(1)}
      <Tooltip content={`${t('editor.zoom.fitHint')} (0)`}>
        <Button
          size="sm"
          h={8}
          px={2}
          fontSize="xs"
          variant="ghost"
          onClick={onFit}
        >
          {t('editor.zoom.fit')}
        </Button>
      </Tooltip>
    </CornerCard>
  )
})
