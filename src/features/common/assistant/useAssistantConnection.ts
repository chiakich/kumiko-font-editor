import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import {
  resumeAssistant,
  useAssistantStore,
} from '@/features/common/assistant/assistantConnection'

export const useAssistantConnection = () => {
  const { t } = useTranslation()
  const reason = useAssistantStore((state) =>
    state.status === 'off' ? state.reason : undefined
  )

  useEffect(() => {
    void resumeAssistant()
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
