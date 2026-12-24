import type {
  OutlineFault,
  OutlineFaultKind,
} from '@/lib/qualityCheck/outlineFaults'

// What so many glyphs of a font have is how it is made, not a slip.
export interface FaultHabit {
  kind: OutlineFaultKind
  count: number
  glyphCount: number
}

// Harder to become one than to stay one, or marks would come and go.
const START = { share: 0.03, count: 30, glyphs: 200 }
const STAY = { share: 0.02, count: 20, glyphs: 150 }

export const HABIT_KINDS: OutlineFaultKind[] = [
  'scrap',
  'doubledPoint',
  'spike',
  'nearLevel',
]

export const canBeHabit = ({
  isBlocking,
  kind,
}: Pick<OutlineFault, 'isBlocking' | 'kind'>) =>
  !isBlocking && HABIT_KINDS.includes(kind)

// Fewer glyphs never have one, whatever was found before.
export const FEWEST_GLYPHS = STAY.glyphs

export const hasTooFewGlyphs = (glyphCount: number, before: FaultHabit[]) =>
  glyphCount < (before.length > 0 ? STAY : START).glyphs

// One entry for each glyph that is drawn.
export const findFaultHabits = (
  kindsOfGlyphs: OutlineFaultKind[][],
  before: FaultHabit[] = []
): FaultHabit[] => {
  const glyphCount = kindsOfGlyphs.length
  if (hasTooFewGlyphs(glyphCount, before)) return []
  return HABIT_KINDS.flatMap((kind) => {
    const count = kindsOfGlyphs.filter((kinds) => kinds.includes(kind)).length
    const least = before.some((habit) => habit.kind === kind) ? STAY : START
    return count >= least.count && count > glyphCount * least.share
      ? { kind, count, glyphCount }
      : []
  })
}
