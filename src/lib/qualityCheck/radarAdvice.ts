import i18n from '@/i18n'
import {
  RADAR_OUTLIER_Z,
  formatRadarValue,
  type RadarReason,
} from '@/lib/qualityCheck/qualityRadar'
import type { StructureSide } from '@/lib/qualityCheck/structureMetrics'

/**
 * 把工程向的 RadarReason（z-score、中位數）翻譯成素人能讀的白話建議：
 * 「哪裡不對、跟大家差多少、往哪個方向調」。純函數，UI 各處共用。
 */

export type AdviceSeverity = 'notice' | 'warning'

export interface RadarAdvice {
  key: string
  severity: AdviceSeverity
  /** 一句話描述問題（白話，不含數字） */
  title: string
  /** 目前值 vs 群體常見範圍 */
  detail: string
  /** 建議的調整方向；無明確機械修法時為 null */
  action: string | null
}

const formatDelta = (reason: RadarReason) =>
  formatRadarValue(Math.abs(reason.value - reason.median), reason.format)

// Beyond twice the weight a number says little, as for a hairline.
const isMuch = (topic: string, { value, median }: RadarReason) =>
  /[sS]troke\.low$/.test(topic) && median > value * 2

const formatPercent = (ratio: number) => `${Math.round(ratio * 100)}%`

// How much the strokes have to change from what they are now.
const changeToMedian = ({ value, median }: RadarReason) =>
  formatPercent(Math.abs(median - value) / (value || median))

const relativeDelta = ({ value, median }: RadarReason) =>
  formatPercent(Math.abs(value / median - 1))

const translate = (key: string, values: Record<string, string> = {}) =>
  i18n.t(`radarAdvice.${key}`, values)

const describeBasis = (kind: 'basis' | 'from', reason: RadarReason) =>
  translate(
    `${kind}.${reason.basis === 'same-part' ? 'samePart' : reason.basis}`,
    {
      part: reason.part ?? '',
    }
  )

type Text = Pick<RadarAdvice, 'title' | 'action'>

const describe = (topic: string, reason: RadarReason, delta: string): Text => {
  const values = {
    basis: describeBasis('basis', reason),
    from: describeBasis('from', reason),
    part: reason.part ?? '',
    delta,
  }
  return {
    title: translate(`${topic}.title`, values),
    action: translate(
      `${topic}.${isMuch(topic, reason) ? 'actionMuch' : 'action'}`,
      values
    ),
  }
}

const describeSamePart = (reason: RadarReason): Text => {
  const [, measure, axis, index] = reason.key.split(':')
  const high = reason.zScore > 0
  if (measure === 'stroke') {
    return describe(
      `samePartStroke.${high ? 'high' : 'low'}`,
      reason,
      changeToMedian(reason)
    )
  }
  const isSideways = (axis === 'horizontal') === (measure === 'edge')
  // The outer edge of a right-hand part is measured from the right.
  const isMirrored = isSideways && measure === 'edge' && index === '1'
  const [there, back] = isSideways ? ['right', 'left'] : ['up', 'down']
  return describe(
    `samePartPlace.${high !== isMirrored ? there : back}`,
    reason,
    formatDelta(reason)
  )
}

const TOPICS: Record<string, string> = {
  'face:widthRatio': 'width',
  'face:heightRatio': 'height',
  'gap:x': 'gapX',
  'gap:y': 'gapY',
  'part-gap:x': 'partGapX',
  'part-gap:y': 'partGapY',
  'ink:toFace': 'ink',
  'ink:toEm': 'ink',
  'ink:stroke': 'stroke',
  'part-stroke:x': 'partStrokeX',
  'part-stroke:y': 'partStrokeY',
  'balance:centroidX': 'centroidX',
  'balance:centroidY': 'centroidY',
}

const describeBody = (reason: RadarReason): Text => {
  const level = reason.zScore > 0 ? 'high' : 'low'

  if (reason.basis === 'same-part') {
    return describeSamePart(reason)
  }

  if (reason.key === 'bearing:symmetryH') {
    // Moving all of it changes both sides, so half of the difference is enough.
    const shift = Math.abs(reason.value - reason.median) / 2
    return describe(
      `symmetry.${level}`,
      reason,
      formatRadarValue(shift, 'units')
    )
  }

  if (reason.key.startsWith('bearing:')) {
    const side = reason.key.split(':')[1] as StructureSide
    return {
      title: translate(`bearing.${level}.title`, {
        side: translate(`side.${side}`),
        basis: describeBasis('basis', reason),
      }),
      action: translate(`bearing.${level}.action.${side}`, {
        delta: formatDelta(reason),
      }),
    }
  }

  const topic = TOPICS[reason.key]
  if (!topic) {
    return { title: translate('other', { label: reason.label }), action: null }
  }
  const delta =
    topic === 'stroke'
      ? changeToMedian(reason)
      : topic.startsWith('partStroke')
        ? relativeDelta(reason)
        : formatDelta(reason)
  return describe(`${topic}.${level}`, reason, delta)
}

const describeRange = (reason: RadarReason) =>
  translate('range', {
    value: formatRadarValue(reason.value, reason.format),
    basis: describeBasis('basis', reason),
    low: formatRadarValue(reason.p10, reason.format),
    high: formatRadarValue(reason.p90, reason.format),
  })

export const buildRadarAdvice = (reason: RadarReason): RadarAdvice => {
  const { title, action } = describeBody(reason)
  return {
    key: reason.key,
    severity: Math.abs(reason.zScore) >= RADAR_OUTLIER_Z ? 'warning' : 'notice',
    title,
    detail: describeRange(reason),
    action,
  }
}
