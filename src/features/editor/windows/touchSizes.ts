const TARGET = '44px'
const PHONE = '@media (max-width: 63.99rem)'

// The controls are shared with wide windows, where they are smaller.
export const TOUCH_SHEET = {
  [PHONE]: {
    '& button:not([role=switch])': { minHeight: TARGET, minWidth: TARGET },
    '& input:not([type=checkbox], [type=file])': { minHeight: TARGET },
    '& [data-scope=slider][data-part=control]': { minHeight: TARGET },
    // Too small to hit, and the field can be typed in.
    '& [data-stepper]': { display: 'none' },
  },
}

export const TOUCH_BAR = {
  [PHONE]: { '& button, & input': { minHeight: TARGET, minWidth: TARGET } },
}

// On a phone a bar stays one row, which scrolls where it is too long.
export const ONE_ROW = {
  flexWrap: { base: 'nowrap', lg: 'wrap' },
  justifyContent: { base: 'safe center', lg: 'center' },
  maxW: '100%',
  overflowX: { base: 'auto', lg: 'visible' },
} as const
export const SCROLLING_ROW = {
  scrollbarWidth: 'none',
  '& > *': { flexShrink: 0 },
} as const
