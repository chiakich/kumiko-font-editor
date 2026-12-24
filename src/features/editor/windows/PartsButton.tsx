import { Button } from '@chakra-ui/react'
import { Puzzle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import { usePartsLabel } from '@/features/editor/windows/usePartsLabel'
import { OPENER } from '@/features/editor/windows/opener'
import {
  toggleParts,
  useWindowStore,
} from '@/features/editor/windows/windowStore'

export function PartsButton() {
  const { t } = useTranslation()
  const label = usePartsLabel()
  const isOpen = useWindowStore((state) => state.parts.isOpen)
  const missing = useWindowStore((state) => state.missing.length)
  return (
    <Button
      {...{ [OPENER]: 'parts' }}
      size="sm"
      h={8}
      px={2.5}
      gap={1.5}
      fontSize="xs"
      flexShrink={0}
      variant={missing > 0 ? 'solid' : 'ghost'}
      _expanded={missing > 0 ? { bg: 'primary' } : { bg: 'muted' }}
      aria-expanded={isOpen}
      onClick={toggleParts}
    >
      <Puzzle width={16} height={16} aria-hidden="true" />
      {label}
      {missing > 0 ? (
        <span>{t('editor.parts.missing', { count: missing })}</span>
      ) : null}
    </Button>
  )
}
