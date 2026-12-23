import { hashString } from '@/lib/hash'
import type { Stroke } from '@/lib/strokes/stroke'
import {
  readStrokeRecord,
  writeStrokeRecord,
} from '@/lib/strokes/strokeRecords'

const ATTRIBUTE = 'data-kumiko-strokes'

// Tells whether the outline is still the one that was copied.
const describe = (pathData: string) => `h${hashString(pathData)}`

// Centre lines for another glyph of this editor; other apps ignore them.
export const writeStrokesAttribute = (
  paths: Array<{ stroke?: Stroke }>,
  pathData: string
) => {
  const records = paths.flatMap(({ stroke }, contour) =>
    stroke
      ? [writeStrokeRecord(contour, { ...stroke, outline: describe(pathData) })]
      : []
  )
  return records.length > 0 ? ` ${ATTRIBUTE}='${JSON.stringify(records)}'` : ''
}

export const readStrokesAttribute = (
  svg: string,
  pathData: string
): Map<number, Stroke> => {
  const text = new RegExp(`${ATTRIBUTE}='([^']*)'`).exec(svg)?.[1]
  let records: unknown = null
  try {
    records = text ? JSON.parse(text) : null
  } catch {
    // It is only an extra.
  }
  const strokes = new Map<number, Stroke>()
  for (const item of Array.isArray(records) ? records : []) {
    const record = readStrokeRecord(item)
    if (record?.stroke.outline === describe(pathData)) {
      const { line, weight, cut, startWeight, endWeight } = record.stroke
      strokes.set(record.contour, { line, weight, cut, startWeight, endWeight })
    }
  }
  return strokes
}
