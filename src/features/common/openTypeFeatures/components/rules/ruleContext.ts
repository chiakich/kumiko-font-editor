import { createContext, useContext } from 'react'
import type { FontData } from '@/domain'
import type {
  GlyphClass,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures'

export interface RuleContextValue {
  advanceField: 'xAdvance' | 'yAdvance'
  classById: ReadonlyMap<string, GlyphClass>
  fontData: FontData | null
  // The glyph being looked at, drawn for every class that contains it.
  focusGlyphId?: string
  state: OpenTypeFeaturesState
  onStateChange: (next: OpenTypeFeaturesState) => void
  isIncomplete: (rule: Rule) => boolean
}

export const RuleContext = createContext<RuleContextValue | null>(null)

export const useRuleContext = () => {
  const context = useContext(RuleContext)
  if (!context) {
    throw new Error('Rule cards need a RuleContext.')
  }
  return context
}
