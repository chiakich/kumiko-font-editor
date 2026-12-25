import {
  RADAR_OUTLIER_Z,
  formatRadarValue,
  type RadarReason,
} from '@/lib/qualityCheck/qualityRadar'
import {
  sideLabels,
  type StructureSide,
} from '@/lib/qualityCheck/structureMetrics'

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

const BEARING_ACTIONS: Record<StructureSide, [string, string]> = {
  // [偏多（留白過大）, 偏少（留白過小）]
  left: ['將左側筆畫往左延伸或整體左移', '將左側筆畫往內收或整體右移'],
  right: ['將右側筆畫往右延伸或整體右移', '將右側筆畫往內收或整體左移'],
  top: ['將頂部筆畫往上延伸', '將頂部筆畫往下收'],
  bottom: ['將底部筆畫往下延伸', '將底部筆畫往上收'],
}

const formatDelta = (reason: RadarReason) =>
  formatRadarValue(Math.abs(reason.value - reason.median), reason.format)

const formatPercent = (ratio: number) => `${Math.round(ratio * 100)}%`

// How much the strokes have to change from what they are now.
const changeToMedian = ({ value, median }: RadarReason) =>
  formatPercent(Math.abs(median - value) / (value || median))

const relativeDelta = ({ value, median }: RadarReason) =>
  formatPercent(Math.abs(value / median - 1))

const basisLabel = (reason: RadarReason) => {
  if (reason.basis === 'reference') {
    return '參考結構校正值'
  }
  if (reason.basis === 'same-part') {
    return `其他字裡的「${reason.part}」`
  }
  return reason.basis === 'baseline' ? '編輯前的字形' : '複雜度相近的字'
}

const basisPrefix = (reason: RadarReason) =>
  reason.basis === 'reference'
    ? '以參考結構校正後來看'
    : `以${basisLabel(reason)}來看`

const describeSamePart = (
  reason: RadarReason
): Pick<RadarAdvice, 'title' | 'action'> => {
  const [, measure, axis, index] = reason.key.split(':')
  const high = reason.zScore > 0
  const part = `「${reason.part}」`
  if (measure === 'stroke') {
    return {
      title: `${part}的筆畫比${basisLabel(reason)}偏${high ? '粗' : '細'}`,
      action: `將${part}${high ? '調細' : '加粗'}約 ${changeToMedian(reason)}`,
    }
  }
  const isSideways = (axis === 'horizontal') === (measure === 'edge')
  // The outer edge of a right-hand part is measured from the right.
  const isMirrored = isSideways && measure === 'edge' && index === '1'
  const [there, back] = isSideways ? ['右', '左'] : ['上', '下']
  const isBeyond = high !== isMirrored
  return {
    title: `${part}比${basisLabel(reason)}更靠${isBeyond ? there : back}`,
    action: `將${part}往${isBeyond ? back : there}移約 ${formatDelta(reason)}`,
  }
}

const describeBody = (
  reason: RadarReason
): Pick<RadarAdvice, 'title' | 'action'> => {
  const high = reason.zScore > 0
  const delta = formatDelta(reason)

  if (reason.basis === 'same-part') {
    return describeSamePart(reason)
  }

  // 對稱性 key 也帶 bearing: 前綴，必須在逐側邊距的前綴判斷之前處理
  if (reason.key === 'bearing:symmetryH') {
    // value = lsb − rsb；偏高表示左留白多 → 字整體偏右。
    // 整體平移 d 會讓 lsb−rsb 變動 2d，故建議量為差距的一半
    const shift = formatRadarValue(
      Math.abs(reason.value - reason.median) / 2,
      'units'
    )
    return {
      title: `左右皆框架筆畫的字未視覺置中，整體偏${high ? '右' : '左'}`,
      action: `將整體往${high ? '左' : '右'}移約 ${shift}`,
    }
  }

  if (reason.key.startsWith('bearing:')) {
    const side = reason.key.split(':')[1] as StructureSide
    return {
      title: `${sideLabels[side]}留白比${basisLabel(reason)}${high ? '多' : '少'}`,
      action: `${BEARING_ACTIONS[side][high ? 0 : 1]}約 ${delta}`,
    }
  }

  switch (reason.key) {
    case 'face:widthRatio':
      return {
        title: `${basisPrefix(reason)}，字面偏${high ? '寬' : '窄'}`,
        action: `將字面寬度${high ? '收窄' : '拉寬'}約 ${delta}`,
      }
    case 'face:heightRatio':
      return {
        title: `${basisPrefix(reason)}，字面偏${high ? '高' : '矮'}`,
        action: `將字面高度${high ? '壓低' : '加高'}約 ${delta}`,
      }
    case 'gap:x':
      return {
        title: `${basisPrefix(reason)}，左右部件間隔偏${high ? '開' : '擠'}`,
        action: high
          ? '將左右部件互相靠攏，或檢查部件是否放錯位置'
          : '將左右部件稍微拉開',
      }
    case 'gap:y':
      return {
        title: `${basisPrefix(reason)}，上下部件間隔偏${high ? '開' : '擠'}`,
        action: high
          ? '將上下部件互相靠攏，或檢查部件是否放錯位置'
          : '將上下部件稍微拉開',
      }
    case 'part-gap:x':
      return {
        title: `左右部件相向邊緣的間距偏${high ? '開' : '擠'}`,
        action: high
          ? `將左右部件互相靠攏約 ${delta}`
          : `將左右部件互相拉開約 ${delta}`,
      }
    case 'part-gap:y':
      return {
        title: `上下部件相向邊緣的間距偏${high ? '開' : '擠'}`,
        action: high
          ? `將上下部件互相靠攏約 ${delta}`
          : `將上下部件互相拉開約 ${delta}`,
      }
    case 'ink:toFace':
    case 'ink:toEm':
      return {
        title: `筆畫整體偏${high ? '粗重' : '細淡'}，排版時這個字會比其他字${high ? '黑' : '淺'}`,
        action: `將筆畫${high ? '調細' : '加粗'}，讓灰度接近其他字`,
      }
    case 'ink:stroke':
      return {
        title: `筆畫比${basisLabel(reason)}偏${high ? '粗' : '細'}`,
        action: `將筆畫${high ? '調細' : '加粗'}約 ${changeToMedian(reason)}`,
      }
    case 'part-stroke:x':
    case 'part-stroke:y': {
      const [first, second] =
        reason.key === 'part-stroke:x'
          ? ['左側部件', '右側部件']
          : ['上方部件', '下方部件']
      return {
        title: `${first}的筆畫相對${second}偏${high ? '粗' : '細'}`,
        action: `將${first}${high ? '調細' : '加粗'}或將${second}${high ? '加粗' : '調細'}，兩者粗細差約 ${relativeDelta(reason)}`,
      }
    }
    case 'balance:centroidX':
      return {
        title: `視覺重心比${basisLabel(reason)}偏${high ? '右' : '左'}，字看起來會往${high ? '右' : '左'}倒`,
        action: `將整體往${high ? '左' : '右'}移，或加強${high ? '左' : '右'}半部筆畫`,
      }
    case 'balance:centroidY':
      return {
        title: `視覺重心比${basisLabel(reason)}偏${high ? '高' : '低'}，字看起來會${high ? '頭重腳輕' : '下墜'}`,
        action: `將整體往${high ? '下' : '上'}調整重量分布`,
      }
    default:
      return { title: `${reason.label}明顯偏離群體`, action: null }
  }
}

const describeRange = (reason: RadarReason) =>
  `目前 ${formatRadarValue(reason.value, reason.format)}，${basisLabel(reason)}常見 ${formatRadarValue(reason.p10, reason.format)}–${formatRadarValue(reason.p90, reason.format)}`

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
