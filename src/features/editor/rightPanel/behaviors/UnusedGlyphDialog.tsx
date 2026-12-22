import { Button, Dialog, Portal } from '@chakra-ui/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import { deleteGlyphsWithUndo } from '@/features/common/glyphInspector/utils/deleteGlyphs'
import { useFlushCurrentDraft } from '@/hooks/useFlushCurrentDraft'

interface UnusedGlyphDialogProps {
  glyphIds: readonly string[]
  onClose: () => void
}

export function UnusedGlyphDialog({
  glyphIds,
  onClose,
}: UnusedGlyphDialogProps) {
  const { t } = useTranslation()
  const flushCurrentDraft = useFlushCurrentDraft()
  const keepRef = useRef<HTMLButtonElement>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const deleteGlyphs = async () => {
    setIsDeleting(true)
    try {
      await deleteGlyphsWithUndo([...glyphIds])
      await flushCurrentDraft()
      onClose()
    } catch (error) {
      toaster.create({
        title: t('editor.unusedGlyphDeleteSaveFailed'),
        description: t('editor.unusedGlyphDeleteSaveFailedDescription'),
        type: 'error',
        duration: 3600,
        closable: true,
      })
      console.warn('Deleting an unused glyph failed.', error)
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <Dialog.Root
      open={glyphIds.length > 0}
      initialFocusEl={() => keepRef.current}
      role="alertdialog"
      onOpenChange={(event) => {
        if (!event.open) {
          onClose()
        }
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header fontSize="lg" fontWeight="bold">
              {t('editor.unusedGlyph')}
            </Dialog.Header>
            <Dialog.Body>
              {t('editor.unusedGlyphBody', { glyphs: glyphIds.join('、') })}
            </Dialog.Body>
            <Dialog.Footer>
              <Button ref={keepRef} onClick={onClose}>
                {t('editor.keep')}
              </Button>
              <Button
                colorPalette="red"
                loading={isDeleting}
                onClick={() => void deleteGlyphs()}
              >
                {t('editor.delete')}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
