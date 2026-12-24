import type { TFunction } from 'i18next'
import type { OutlineFault } from '@/lib/qualityCheck/outlineFaults'

const keyOf = ({ kind, isUpright, isCancelled }: OutlineFault) => {
  if (kind === 'nearLevel') return isUpright ? 'nearUpright' : 'nearLevel'
  if (kind === 'doubledContour' && isCancelled) return 'cancelledContour'
  return kind
}

export const describeFault = (
  t: TFunction,
  fault: OutlineFault,
  canFix = fault.canFix
) => {
  const key = `editor.outlineMarks.${keyOf(fault)}`
  return {
    title: t(`${key}.title`),
    text: t(`${key}.text`, { offBy: fault.offBy }),
    // How to go on, by the button or by hand.
    hint: t(`${key}.${canFix ? 'fix' : 'byHand'}`),
  }
}
