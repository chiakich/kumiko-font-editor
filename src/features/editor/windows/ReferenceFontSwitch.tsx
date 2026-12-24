import { useDisclosure } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import {
  closeComparison,
  isComparedBehind,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import { ReferenceFontSettingsModal } from '@/features/editor/rightPanel/components/ReferenceFontSettingsModal'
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
  // Never shown together with a compared character.
  const isShown = Boolean(name) && isVisible && !isComparing

  return (
    <>
      <DockSwitch
        label={t('editor.referenceFont')}
        hint={name ? name : t('editor.dock.pickFont')}
        isOn={isShown}
        onClick={() => {
          if (!name) {
            settings.onOpen()
            return
          }
          if (isComparing) closeComparison()
          setVisible(!isShown)
        }}
      />
      {name ? (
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
