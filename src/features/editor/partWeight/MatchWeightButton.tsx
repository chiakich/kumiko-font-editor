import { Text } from '@chakra-ui/react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import { BarButton } from '@/features/editor/canvas/workspace/components/BarButton'
import { describeWeight } from '@/features/editor/partWeight/describeWeight'
import { useWeightOffer } from '@/features/editor/partWeight/partWeightContext'
import {
  isDetailsFolded,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import { isRoomyWindow, useIsWide } from '@/features/editor/windows/windowSize'

const isSectionShown = () => {
  const state = useWindowStore.getState()
  return state.tab === 'selection' && !isDetailsFolded(state, isRoomyWindow())
}

// In the bar at the selection. A phone has room for it only in the sheet.
export const MatchWeightButton = memo(function MatchWeightButton() {
  const { t } = useTranslation()
  const offer = useWeightOffer()
  const isWide = useIsWide()
  if (!offer || !isWide) return null
  const weights = describeWeight(t, offer.target)
  return (
    <BarButton
      title={`${t(`editor.partWeightHint.${offer.from}`)} (${weights})`}
      // Leaving a field would set its value first.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        // The button goes away.
        if (document.activeElement === event.currentTarget) {
          event.currentTarget.parentElement?.focus()
        }
        const issue = offer.match(offer.target)
        if (issue && !isSectionShown()) {
          toaster.create({
            title: t(`editor.partWeightIssue.${issue}`),
            type: 'info',
            duration: 5000,
            closable: true,
          })
        }
      }}
    >
      {t(`editor.partWeightMatch.${offer.from}`)}
      <Text
        as="span"
        display={{ base: 'none', xl: 'inline' }}
        fontFamily="mono"
        fontWeight="normal"
      >
        {weights}
      </Text>
    </BarButton>
  )
})
