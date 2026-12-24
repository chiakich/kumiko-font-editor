import { Box, Button, HStack, IconButton } from '@chakra-ui/react'
import { NavArrowLeft } from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import type { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import { BehaviorsPanel } from '@/features/editor/rightPanel/behaviors/BehaviorsPanel'
import { KerningPanel } from '@/features/editor/rightPanel/kerning/KerningPanel'
import { showPage } from '@/features/editor/windows/windowStore'
import type { EditorPage } from '@/store'

// Too much for a row that opens in place.
export function GlyphPageView({
  page,
  panel,
  glyph,
}: {
  page: EditorPage
  panel: ReturnType<typeof useRightPanelModel>
  glyph: GlyphData
}) {
  const { t } = useTranslation()
  return (
    <Box>
      <HStack gap={1} mb={3} ml={-1.5}>
        <IconButton
          autoFocus
          size="sm"
          boxSize={{ base: 11, lg: 8 }}
          variant="ghost"
          aria-label={t('editor.windows.back')}
          title={t('editor.windows.back')}
          onClick={() => {
            showPage(null)
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>('[data-row="features"] button')
                ?.focus()
            )
          }}
        >
          <NavArrowLeft width={18} height={18} aria-hidden="true" />
        </IconButton>
        <HStack
          gap={1}
          role="group"
          aria-label={t('editor.windows.featuresAndKerning')}
        >
          {(['features', 'kerning'] as const).map((name) => (
            <Button
              key={name}
              size="sm"
              h={{ base: 11, lg: 8 }}
              variant={name === page ? 'solid' : 'ghost'}
              aria-pressed={name === page}
              onClick={() => showPage(name)}
            >
              {t(`editor.windows.${name}Page`)}
            </Button>
          ))}
        </HStack>
      </HStack>
      {page === 'kerning' ? (
        <KerningPanel fontData={panel.fontData} />
      ) : panel.fontData ? (
        <BehaviorsPanel fontData={panel.fontData} glyph={glyph} />
      ) : null}
    </Box>
  )
}
