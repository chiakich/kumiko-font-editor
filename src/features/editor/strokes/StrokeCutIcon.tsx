import type { StrokeCut } from '@/domain'

const SHAPES: Record<StrokeCut, string> = {
  square: 'M2.5 11.5 L9.5 4.5 L13.5 8.5 L6.5 15.5',
  level: 'M2.5 11 L9 4 L16 4 L6 15',
  round: 'M2.5 11.5 L9 5 A2.9 2.9 0 0 1 13 9 L6.5 15.5',
}

// The end of a slanted stroke, where the three differ.
export function StrokeCutIcon({ cut }: { cut: StrokeCut }) {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={SHAPES[cut]} />
    </svg>
  )
}
