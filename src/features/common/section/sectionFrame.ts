import { createContext } from 'react'

// `plain` stands in a window with others, `bare` in a row that names it.
type SectionFrame = 'card' | 'plain' | 'bare'

export const SectionFrameContext = createContext<SectionFrame>('card')
