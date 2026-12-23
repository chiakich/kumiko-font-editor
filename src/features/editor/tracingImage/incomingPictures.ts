import { pickTracingImage } from '@/features/editor/tracingImage/tracingImageStore'

export const pasteTracingImage = async () => {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((name) => name.startsWith('image/'))
      if (type) {
        pickTracingImage(await item.getType(type))
        return
      }
    }
  } catch (error) {
    // Some browsers do not let a page read pictures.
    console.warn(error)
  }
}
