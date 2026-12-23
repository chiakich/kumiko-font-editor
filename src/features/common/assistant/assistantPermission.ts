import { create } from 'zustand'

// Reading is what the user allows by connecting; adding glyphs is separate.
export const useAssistantPermission = create(() => ({ canWrite: false }))

export const allowAssistantWriting = (canWrite: boolean) =>
  useAssistantPermission.setState({ canWrite })

export const canAssistantWrite = () =>
  useAssistantPermission.getState().canWrite
