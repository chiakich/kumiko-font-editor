import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import {
  rememberAssistant,
  resumeAssistant,
  useAssistantStore,
} from '@/features/common/assistant/assistantConnection'

export const useAssistantConnection = () => {
  const { t } = useTranslation()
  const reason = useAssistantStore((state) =>
    state.status === 'off' ? state.reason : undefined
  )

  useEffect(() => {
    const resume = () => void resumeAssistant()
    resume()
    window.addEventListener('pagehide', rememberAssistant)
    window.addEventListener('pageshow', resume)
    // A tab that the browser discards is frozen first.
    document.addEventListener('freeze', rememberAssistant)
    document.addEventListener('resume', resume)
    return () => {
      window.removeEventListener('pagehide', rememberAssistant)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('freeze', rememberAssistant)
      document.removeEventListener('resume', resume)
    }
  }, [])

  useEffect(() => {
    if (reason) {
      toaster.create({
        title: t(`assistant.${reason}`),
        type: 'info',
        duration: 3600,
        closable: true,
      })
    }
  }, [reason, t])
}
