import { toaster } from '@/components/ui/toaster'
import { pickTracingImage } from '@/features/editor/tracingImage/tracingImageStore'
import i18n from '@/i18n'

export interface PastedContent {
  text: string
  picture: File | null
}

// The paste event that follows the shortcut needs no permission. Null when a
// browser sends none.
export const waitForPaste = () =>
  new Promise<PastedContent | null>((resolve) => {
    const finish = (content: PastedContent | null) => {
      window.clearTimeout(timer)
      window.removeEventListener('paste', handlePaste, true)
      resolve(content)
    }
    const handlePaste = (event: ClipboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const files = [...(event.clipboardData?.files ?? [])]
      const picture = files.find(({ type }) => type.startsWith('image/'))
      const text = event.clipboardData?.getData('text/plain') ?? ''
      // A copied file comes with its name, which can even read as a path.
      const isFileName = picture && text.split(/\r?\n/).includes(picture.name)
      finish({ text: isFileName ? '' : text, picture: picture ?? null })
    }
    const timer = window.setTimeout(() => finish(null), 250)
    window.addEventListener('paste', handlePaste, true)
  })

const readPicture = async () => {
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((name) => name.startsWith('image/'))
    if (type) return item.getType(type)
  }
  return null
}

export const pasteTracingImage = async (
  text: string,
  content: PastedContent | null
) => {
  if (text.trim()) return
  if (content) {
    if (content.picture) pickTracingImage(content.picture)
    return
  }
  try {
    const picture = await readPicture()
    if (picture) pickTracingImage(picture)
  } catch (error) {
    console.warn(error)
    toaster.create({
      title: i18n.t('editor.tracingPasteRefused'),
      type: 'info',
      duration: 6000,
      closable: true,
    })
  }
}
