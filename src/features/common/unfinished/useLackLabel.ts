import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { Lack } from '@/lib/components/unfinishedLayers'
import { useStore } from '@/store'

export const useLackLabel = () => {
  const { t, i18n } = useTranslation()
  const sources = useStore((state) => state.fontData?.sources)
  return useCallback(
    (lacks: Lack[]) => {
      const labels = lacks.map(({ masterId, parts, copyOf }) => {
        const nameOf = (id: string) => sources?.[id]?.name ?? id
        const master = masterId ? nameOf(masterId) : ''
        if (copyOf) {
          return t('unfinished.copiedMaster', {
            master,
            source: nameOf(copyOf),
          })
        }
        const names = parts.map((part) => t('unfinished.part', { part }))
        const list = new Intl.ListFormat(i18n.language, {
          type: 'conjunction',
        }).format(names)
        return parts.length === 0
          ? t('unfinished.blankMaster', { master })
          : master
            ? t('unfinished.lacksInMaster', { master, parts: list })
            : t('unfinished.lacks', { parts: list })
      })
      return labels.join(t('unfinished.separator'))
    },
    [i18n.language, sources, t]
  )
}
