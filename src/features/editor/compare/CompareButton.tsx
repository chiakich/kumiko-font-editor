import { Button } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import {
  closeComparison,
  openComparison,
  useCompareStore,
} from '@/features/editor/compare/compareStore'

export function CompareButton() {
  const { t } = useTranslation()
  const isOpen = useCompareStore((state) => state.isOpen)

  return (
    <Tooltip content={t('editor.compare.startHint')}>
      <Button
        size="xs"
        variant={isOpen ? 'solid' : 'outline'}
        aria-pressed={isOpen}
        onClick={isOpen ? closeComparison : openComparison}
      >
        {t('editor.compare.title')}
      </Button>
    </Tooltip>
  )
}
