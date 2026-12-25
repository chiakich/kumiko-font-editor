import { create } from 'zustand'

// The character of the system font that is drawn over.
interface TemplateState {
  // Of the character that is edited, for the switch.
  isShown: boolean
  canShow: boolean
  // What was chosen by hand: not at all, or also behind this drawn character.
  isOff: boolean
  askedFor: string | null
}

export const useTemplateStore = create<TemplateState>(() => ({
  isShown: false,
  canShow: false,
  isOff: false,
  askedFor: null,
}))

export const showTemplate = (glyphId: string) =>
  useTemplateStore.setState({ isOff: false, askedFor: glyphId })

export const hideTemplate = () =>
  useTemplateStore.setState({ isOff: true, askedFor: null })
