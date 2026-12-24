const ROUND = { borderRadius: '9999px', cornerShape: 'round' }

export const ROUND_CONTROLS = {
  cornerShape: 'round',
  '& button, & input': ROUND,
}

// Half of one row of touch targets: a bar that wraps becomes a rounded card.
export const BAR_RADIUS = '27px'

export const CAPSULE = {
  h: '46px',
  // As much room beside the outer buttons as above them.
  px: 1.5,
  gap: 0.5,
  bg: 'card',
  color: 'foreground',
  border: '1px solid',
  borderColor: 'controlBorder',
  borderRadius: 'full',
  boxShadow: 'med',
  css: ROUND_CONTROLS,
} as const
