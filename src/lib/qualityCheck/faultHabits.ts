import type { PathData } from '@/domain'
import {
  listOutlineFaults,
  type OutlineFaultKind,
} from '@/lib/qualityCheck/outlineFaults'

// What this many of the glyphs have is how the font is made, not a slip.
const HABIT_SHARE = 0.03
const HABIT_GLYPHS = 200
const HABIT_SAMPLE = 500
const HABITS = new Set<OutlineFaultKind>([
  'scrap',
  'doubledPoint',
  'spike',
  'nearLevel',
])

export const findFaultHabits = (
  glyphs: Array<{ paths: PathData[] }>,
  unitsPerEm: number
): OutlineFaultKind[] => {
  const drawn = glyphs.filter(({ paths }) => paths.length > 0)
  if (drawn.length < HABIT_GLYPHS) return []
  const step = Math.max(1, drawn.length / HABIT_SAMPLE)
  const count = Math.floor(drawn.length / step)
  const counts = new Map<OutlineFaultKind, number>()
  for (let index = 0; index < count; index += 1) {
    const { paths } = drawn[Math.floor(index * step)]!
    const kinds = listOutlineFaults(paths, [], unitsPerEm)
      .filter(({ isBlocking }) => !isBlocking)
      .map(({ kind }) => kind)
    for (const kind of new Set(kinds)) {
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
  }
  return [...HABITS].filter(
    (kind) => (counts.get(kind) ?? 0) > count * HABIT_SHARE
  )
}
