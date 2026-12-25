import { Stack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import {
  CopyMasterButton,
  CopyMasterHint,
} from '@/features/common/unfinished/CopyMasterButton'
import {
  useMasterAtAxes,
  useMissingMaster,
} from '@/features/editor/windows/useMissingMaster'
import { useStore } from '@/store'

// Why nothing can be edited where the axes are, and what to do about it.
export function ReadOnlyNote({ glyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  const masterId = useMasterAtAxes()
  const missingId = useMissingMaster(glyph)
  const master = useStore(
    (state) => state.fontData?.sources?.[missingId ?? '']?.name
  )

  return (
    <Stack gap={2} align="flex-start">
      <Text fontSize="xs" color="mutedForeground">
        {missingId
          ? t('editor.windows.noLayerHere', { master })
          : t(
              masterId
                ? 'editor.windows.isAlternateLayer'
                : 'editor.windows.isInterpolated'
            )}
      </Text>
      {missingId ? (
        <>
          <CopyMasterHint glyph={glyph} masterId={missingId} />
          <CopyMasterButton glyph={glyph} masterId={missingId} />
        </>
      ) : null}
    </Stack>
  )
}
