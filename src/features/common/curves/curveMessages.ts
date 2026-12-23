import type { TFunction } from 'i18next'
import type { CurveCommand } from '@/lib/curves/editGlyphCurves'
import type { CurveEditResult } from '@/store/types'

export const describeCurveEdit = (
  t: TFunction,
  command: CurveCommand,
  result: CurveEditResult,
  isBatch: boolean
) => {
  if (result.glyphs === 0) {
    return {
      type: 'info',
      title: t(`curves.${command}None`),
      description: command === 'balance' ? t('curves.balanceNoneDetail') : '',
    }
  }
  const onlySmoothed = command === 'clean' && result.removed === 0
  const title = onlySmoothed
    ? t('curves.smoothed', { count: result.smoothed })
    : t(`curves.${command}Done`, { count: result.changed + result.removed })
  const details = [
    isBatch && t('curves.glyphCount', { count: result.glyphs }),
    onlySmoothed && t('curves.nothingRemoved'),
    !onlySmoothed &&
      result.smoothed > 0 &&
      t('curves.alsoSmoothed', { count: result.smoothed }),
    result.otherLayers > 0 &&
      t('curves.otherLayers', { count: result.otherLayers }),
  ]
  return {
    type: 'success',
    title,
    description: details.filter(Boolean).join(' '),
  }
}
