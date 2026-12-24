import { useTranslation } from 'react-i18next'
import type { KerningOrientation } from '@/lib/kerning/resolveKerning'
import { useIsSetInColumns } from '@/lib/preferences/writingDirection'
import { useStore } from '@/store'

// The panel kerns the text as the canvas sets it.
export const useKerningOrientation = (): KerningOrientation =>
  useIsSetInColumns(useStore((state) => state.projectId))
    ? 'vertical'
    : 'horizontal'

export const useKerningTitle = (key: string) => {
  const { t } = useTranslation()
  const isVertical = useKerningOrientation() === 'vertical'
  return isVertical ? `${t(key)} · ${t('editor.writingVertical')}` : t(key)
}
