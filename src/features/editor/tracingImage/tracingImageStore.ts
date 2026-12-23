import { create } from 'zustand'
import { toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'
import type { PixelBox } from '@/lib/tracingImage/inkShapes'
import type { TracingBox } from '@/lib/tracingImage/placement'
import { readInk } from '@/lib/tracingImage/pictureFiles'
import {
  loadTracingImage,
  loadTracingSheet,
  saveTracingImage,
  saveTracingSheet,
  type TracingImageRecord,
} from '@/lib/tracingImage/tracingImagePersistence'

// Neither the black of the outline nor the blue of the reference font.
export const TRACING_COLOR = '#e8590c'

interface TracingImageState {
  projectId: string | null
  glyphId: string | null
  record: TracingImageRecord | null
  picture: CanvasImageSource | null
  sheet: Blob | null
  isVisible: boolean
  opacity: number
  // What the dialog shows: a new file, or the remembered sheet.
  picking: { id: number; file: Blob | null } | null
  // The character last taken from the sheet.
  lastOnSheet: PixelBox | null
  // Where the picture was before it was adjusted.
  adjustedFrom: TracingBox | null
}

export const useTracingImageStore = create<TracingImageState>(() => ({
  projectId: null,
  glyphId: null,
  record: null,
  picture: null,
  sheet: null,
  isVisible: true,
  opacity: 0.35,
  picking: null,
  lastOnSheet: null,
  adjustedFrom: null,
}))

const { getState, setState } = useTracingImageStore

// Pictures that did not fit in the storage last until the page is closed.
const unsaved = new Map<string, TracingImageRecord>()
let pickings = 0
let removal: { key: string; toast: string } | null = null
const keyOf = (projectId: string, glyphId: string) => `${projectId}\0${glyphId}`

const reportUnsaved = (error: unknown) => {
  console.warn(error)
  toaster.create({
    // The character and its sheet usually fail together.
    id: 'tracing-not-saved',
    title: i18n.t('editor.tracingNotSaved'),
    description: i18n.t('editor.tracingNotSavedHint'),
    type: 'warning',
    duration: 6000,
    closable: true,
  })
}

const save = async (
  projectId: string,
  glyphId: string,
  record: TracingImageRecord | null
) => {
  const key = keyOf(projectId, glyphId)
  try {
    await saveTracingImage(projectId, glyphId, record)
    unsaved.delete(key)
  } catch (error) {
    if (record) unsaved.set(key, record)
    reportUnsaved(error)
  }
}

const isShown = (projectId: string, glyphId: string) =>
  getState().projectId === projectId && getState().glyphId === glyphId

const show = async (
  projectId: string,
  glyphId: string,
  record: TracingImageRecord | null
) => {
  if (!isShown(projectId, glyphId)) return
  setState({ record, picture: null })
  if (!record) return
  const picture = await readInk(record.picture, TRACING_COLOR)
  if (getState().record?.picture === record.picture) setState({ picture })
}

export const openTracingGlyph = async (
  projectId: string | null,
  glyphId: string | null
) => {
  finishAdjusting()
  const isNewProject = getState().projectId !== projectId
  setState({
    projectId,
    glyphId,
    record: null,
    picture: null,
    picking: null,
    ...(isNewProject
      ? { sheet: null, lastOnSheet: null, isVisible: true }
      : null),
  })
  if (!projectId) return
  try {
    if (isNewProject) {
      const sheet = await loadTracingSheet(projectId)
      if (getState().projectId === projectId && !getState().sheet) {
        setState({ sheet })
      }
    }
    if (!glyphId) return
    const record =
      unsaved.get(keyOf(projectId, glyphId)) ??
      (await loadTracingImage(projectId, glyphId))
    if (!getState().record) await show(projectId, glyphId, record)
  } catch (error) {
    console.warn(error)
  }
}

export const setTracingImage = async (record: TracingImageRecord) => {
  const { projectId, glyphId } = getState()
  if (!projectId || !glyphId) return
  setState({
    isVisible: true,
    picking: null,
    adjustedFrom: null,
    record,
    picture: null,
  })
  if (removal?.key === keyOf(projectId, glyphId)) toaster.dismiss(removal.toast)
  await Promise.all([
    show(projectId, glyphId, record),
    save(projectId, glyphId, record),
  ])
}

export const rememberTracingSheet = async (
  sheet: Blob | null,
  lastOnSheet: PixelBox
) => {
  const { projectId } = getState()
  setState({ lastOnSheet })
  if (!projectId || !sheet) return
  setState({ sheet })
  await saveTracingSheet(projectId, sheet).catch(reportUnsaved)
}

// People tend to write the characters in the order in which they are missing.
export const getNextOnSheet = (
  file: Blob | null,
  characters: PixelBox[]
): PixelBox | null => {
  if (characters.length === 1) return characters[0]
  const last = file ? null : getState().lastOnSheet
  if (!last) return null
  const x = last.x + last.width / 2
  const y = last.y + last.height / 2
  const index = characters.findIndex(
    (box) =>
      x >= box.x &&
      x <= box.x + box.width &&
      y >= box.y &&
      y <= box.y + box.height
  )
  return index < 0 ? null : (characters[index + 1] ?? null)
}

export const removeTracingImage = () => {
  const { projectId, glyphId, record } = getState()
  if (!projectId || !glyphId || !record) return
  setState({ record: null, picture: null, adjustedFrom: null })
  unsaved.delete(keyOf(projectId, glyphId))
  void save(projectId, glyphId, null)
  const toast = toaster.create({
    title: i18n.t('editor.tracingRemoved'),
    type: 'info',
    duration: 8000,
    closable: true,
    action: {
      label: i18n.t('editor.tracingRestore'),
      onClick: () => {
        void show(projectId, glyphId, record)
        void save(projectId, glyphId, record)
      },
    },
  })
  removal = { key: keyOf(projectId, glyphId), toast }
}

export const setTracingVisible = (isVisible: boolean) => setState({ isVisible })

export const setTracingOpacity = (opacity: number) => setState({ opacity })

export const pickTracingImage = (file: Blob | null) => {
  finishAdjusting()
  pickings += 1
  setState({ picking: { id: pickings, file } })
}

export const closeTracingPicker = () => setState({ picking: null })

export const startAdjusting = () => {
  const { record } = getState()
  if (record) setState({ adjustedFrom: record.box, isVisible: true })
}

export const moveTracingImage = (box: TracingBox) => {
  const { record, adjustedFrom } = getState()
  if (record && adjustedFrom) setState({ record: { ...record, box } })
}

export function finishAdjusting() {
  const { projectId, glyphId, record, adjustedFrom } = getState()
  if (!adjustedFrom) return
  setState({ adjustedFrom: null })
  if (projectId && glyphId && record && record.box !== adjustedFrom) {
    void save(projectId, glyphId, record)
  }
}

export const cancelAdjusting = () => {
  const { record, adjustedFrom } = getState()
  if (!record || !adjustedFrom) return
  setState({ record: { ...record, box: adjustedFrom }, adjustedFrom: null })
}
