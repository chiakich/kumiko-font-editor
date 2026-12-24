import { Button, Separator } from '@chakra-ui/react'
import { NavArrowLeft } from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import { useReturnToOverview } from '@/features/editor/leftPanel/hooks/useReturnToOverview'
import { CornerCard } from '@/features/editor/windows/CornerCard'
import { EDGE } from '@/features/editor/windows/freeArea'
import { GlyphSteps } from '@/features/editor/windows/GlyphSteps'
import { PartsButton } from '@/features/editor/windows/PartsButton'

export function TopLeftBar() {
  const { t } = useTranslation()
  return (
    <CornerCard
      as="nav"
      aria-label={t('editor.windows.characters')}
      top={`${EDGE}px`}
      left={`${EDGE}px`}
    >
      <Button
        size="sm"
        h={8}
        px={2}
        gap={1}
        fontSize="xs"
        variant="ghost"
        onClick={useReturnToOverview()}
      >
        <NavArrowLeft width={16} height={16} aria-hidden="true" />
        {t('editor.windows.allGlyphs')}
      </Button>
      <Separator orientation="vertical" h={5} borderColor="controlBorder" />
      <GlyphSteps />
      <Separator orientation="vertical" h={5} borderColor="controlBorder" />
      <PartsButton />
    </CornerCard>
  )
}
