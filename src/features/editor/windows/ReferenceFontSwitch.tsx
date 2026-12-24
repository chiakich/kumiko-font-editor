import { useDisclosure } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import {
  closeComparison,
  isComparedBehind,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import { ReferenceFontSettingsModal } from '@/features/editor/rightPanel/components/ReferenceFontSettingsModal'
import {
  hideTemplate,
  showTemplate,
  useTemplateStore,
} from '@/features/editor/template/templateStore'
import {
  DockSettingsButton,
  DockSwitch,
} from '@/features/editor/windows/DockSwitch'
import { useStore } from '@/store'

export function ReferenceFontSwitch({ glyphId }: { glyphId: string | null }) {
  const { t } = useTranslation()
  const settings = useDisclosure()
  const name = useStore((state) => state.referenceFontName)
  const isVisible = useStore((state) => state.referenceFontVisible)
  const setVisible = useStore((state) => state.setReferenceFontVisible)
  const isComparing = useCompareStore((state) =>
    isComparedBehind(state, glyphId)
  )
  const isTemplateShown = useTemplateStore((state) => state.isShown)
  const canShowTemplate = useTemplateStore((state) => state.canShow)
  // Never shown together with a compared character.
  const isShown = name ? isVisible && !isComparing : isTemplateShown

  return (
    <>
      <DockSwitch
        label={t('editor.referenceFont')}
        hint={
          name ||
          t(canShowTemplate ? 'editor.dock.template' : 'editor.dock.pickFont')
        }
        isOn={isShown}
        onClick={() => {
          if (!name && !(canShowTemplate && glyphId)) {
            settings.onOpen()
            return
          }
          if (isComparing) closeComparison()
          if (name) setVisible(!isShown)
          else if (isShown) hideTemplate()
          else showTemplate(glyphId!)
        }}
      />
      {name || isTemplateShown ? (
        <DockSettingsButton
          label={t('editor.referenceFontSettings')}
          onClick={settings.onOpen}
        />
      ) : null}
      <ReferenceFontSettingsModal
        isOpen={settings.open}
        onClose={settings.onClose}
      />
    </>
  )
}
