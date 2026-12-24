import type { TFunction } from 'i18next'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'

export const describeWeight = (t: TFunction, { x, y }: WeightTarget) =>
  [
    ...(x === undefined ? [] : [`${t('editor.strokeWeightUpright')} ${x}`]),
    ...(y === undefined ? [] : [`${t('editor.strokeWeightLevel')} ${y}`]),
  ].join('　')
