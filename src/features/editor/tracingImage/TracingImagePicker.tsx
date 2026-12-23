import {
  Box,
  Button,
  Dialog,
  Flex,
  Portal,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import {
  closeTracingPicker,
  getNextOnSheet,
  pickTracingImage,
  rememberTracingSheet,
  TRACING_COLOR,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'
import {
  cutCharacter,
  findCharacters,
  sharpenCut,
  type CutCharacter,
  type PixelBox,
} from '@/lib/tracingImage/inkShapes'
import type { Size } from '@/lib/tracingImage/placement'
import { getSheetPlace, type SheetPlace } from '@/lib/tracingImage/sheetPlace'
import {
  readSheet,
  writeInk,
  writeSheet,
  type Sheet,
} from '@/lib/tracingImage/pictureFiles'

// Pixels on screen that a finger or hand may move and still tap.
const TAP_SLOP = 8

interface LoadedSheet extends Sheet {
  characters: PixelBox[]
}

interface TracingImagePickerProps {
  id: number
  file: Blob | null
  character: string
  onPick: (picture: Blob, size: Size, sheet: SheetPlace | null) => Promise<void>
}

const findAt = (boxes: PixelBox[], point: { x: number; y: number }) => {
  const distanceTo = (box: PixelBox) =>
    Math.max(
      box.x - point.x,
      point.x - box.x - box.width,
      box.y - point.y,
      point.y - box.y - box.height
    )
  const [nearest] = [...boxes].sort((a, b) => distanceTo(a) - distanceTo(b))
  return nearest &&
    distanceTo(nearest) < Math.max(nearest.width, nearest.height) / 3
    ? nearest
    : null
}

const rectPath = ({ x, y, width, height }: PixelBox) =>
  `M${x} ${y}h${width}v${height}h${-width}z`

export function TracingImagePicker({
  id,
  file,
  character,
  onPick,
}: TracingImagePickerProps) {
  const { t } = useTranslation()
  const [sheet, setSheet] = useState<LoadedSheet | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const [cut, setCut] = useState<CutCharacter | null>(null)
  const [isEmpty, setIsEmpty] = useState(false)
  const [isDrawn, setIsDrawn] = useState(false)
  const [drag, setDrag] = useState<PixelBox | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const pressRef = useRef<{
    x: number
    y: number
    clientX: number
    clientY: number
  } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let isCancelled = false
    const load = async () => {
      const source = file ?? useTracingImageStore.getState().sheet
      if (!source) throw new Error('No picture')
      const read = await readSheet(source)
      if (isCancelled) return
      const characters = findCharacters(read.pixels)
      const first = getNextOnSheet(file, characters)
      setSheet({ ...read, characters })
      setCut(first && cutCharacter(read.pixels, first))
    }
    load().catch((error) => {
      console.warn(error)
      if (!isCancelled) setHasFailed(true)
    })
    return () => {
      isCancelled = true
    }
  }, [file])

  useEffect(() => {
    if (!sheet) return
    canvasRef.current?.getContext('2d')?.drawImage(sheet.canvas, 0, 0)
    confirmRef.current?.focus()
  }, [sheet])

  const frame = (box: PixelBox, isOwnBox = false) => {
    if (!sheet) return
    const next = cutCharacter(sheet.pixels, box)
    setCut(next)
    setIsEmpty(!next)
    setIsDrawn(isOwnBox)
  }

  const toPixels = (event: PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const scale = (sheet?.pixels.width ?? 1) / rect.width
    return {
      x: (event.clientX - rect.left) * scale,
      y: (event.clientY - rect.top) * scale,
      clientX: event.clientX,
      clientY: event.clientY,
    }
  }

  const getDraggedBox = (event: PointerEvent) => {
    const press = pressRef.current
    if (
      !press ||
      (!drag &&
        Math.hypot(
          event.clientX - press.clientX,
          event.clientY - press.clientY
        ) < TAP_SLOP)
    ) {
      return null
    }
    const point = toPixels(event)
    return {
      x: Math.min(press.x, point.x),
      y: Math.min(press.y, point.y),
      width: Math.abs(press.x - point.x),
      height: Math.abs(press.y - point.y),
    }
  }

  const handlePointerUp = (event: PointerEvent) => {
    const press = pressRef.current
    if (!press || !sheet) return
    const box = getDraggedBox(event)
    pressRef.current = null
    setDrag(null)
    if (box) {
      frame(box, true)
      return
    }
    const tapped = findAt(sheet.characters, press)
    if (tapped) frame(tapped)
  }

  const confirm = async () => {
    if (!sheet || !cut || isSaving) return
    setIsSaving(true)
    try {
      const isSheet = sheet.characters.length !== 1 || isDrawn
      const [picture, sheetFile] = await Promise.all([
        writeInk(sharpenCut(cut, sheet.readDetail(cut.box))),
        isSheet && file ? writeSheet(sheet) : null,
      ])
      // Closed meanwhile, or on to another glyph or picture.
      if (useTracingImageStore.getState().picking?.id !== id) return
      if (isSheet) void rememberTracingSheet(sheetFile, cut.box)
      await onPick(picture, cut.box, getSheetPlace(sheet.characters, cut.box))
    } catch (error) {
      console.warn(error)
      setHasFailed(true)
    } finally {
      setIsSaving(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      void confirm()
      return
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
      event.key
    ]
    if (!step || !sheet || sheet.characters.length === 0) return
    event.preventDefault()
    const { characters } = sheet
    const current = cut
      ? characters.indexOf(findAt(characters, cut.box) ?? characters[0])
      : -step
    frame(characters[(current + step + characters.length) % characters.length])
  }

  const hint = !sheet
    ? null
    : isEmpty
      ? t('editor.tracingNoInk')
      : sheet.characters.length > 1
        ? t('editor.tracingTapHint')
        : cut
          ? t('editor.tracingFramedHint')
          : t('editor.tracingDragHint')
  const { width, height } = sheet?.pixels ?? { width: 1, height: 1 }

  return (
    <Dialog.Root
      open
      size="lg"
      onOpenChange={(details) => {
        if (!details.open) closeTracingPicker()
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content bg="background">
            <Dialog.Header>
              {t('editor.tracingPickTitle', { character })}
            </Dialog.Header>
            <DialogCloseButton />
            <Dialog.Body>
              <Stack gap={3}>
                {hasFailed ? (
                  <Text role="alert" fontSize="sm" color="red.400" py={8}>
                    {t('editor.tracingUnreadable')}
                  </Text>
                ) : sheet ? (
                  <>
                    <Text role="status" fontSize="sm">
                      {hint}
                    </Text>
                    <Box
                      tabIndex={0}
                      role="group"
                      aria-label={t('editor.tracingPicture')}
                      position="relative"
                      mx="auto"
                      lineHeight={0}
                      cursor="crosshair"
                      touchAction="none"
                      userSelect="none"
                      outline="1px solid"
                      outlineColor="border"
                      style={{
                        aspectRatio: `${width} / ${height}`,
                        width: `min(100%, calc(56dvh * ${width / height}))`,
                      }}
                      onKeyDown={handleKeyDown}
                      onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0) return
                        event.currentTarget.setPointerCapture(event.pointerId)
                        pressRef.current = toPixels(event)
                      }}
                      onPointerMove={(event) => {
                        const box = event.isPrimary && getDraggedBox(event)
                        if (box) setDrag(box)
                      }}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={() => {
                        pressRef.current = null
                        setDrag(null)
                      }}
                    >
                      <canvas
                        ref={canvasRef}
                        width={width}
                        height={height}
                        style={{ width: '100%', height: '100%' }}
                      />
                      <svg
                        viewBox={`0 0 ${width} ${height}`}
                        preserveAspectRatio="none"
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          inset: 0,
                          width: '100%',
                          height: '100%',
                        }}
                      >
                        {cut && !drag ? (
                          <path
                            d={`M0 0h${width}v${height}h${-width}z${rectPath(cut.box)}`}
                            fill="#000"
                            fillOpacity={0.45}
                            fillRule="evenodd"
                          />
                        ) : null}
                        {sheet.characters.length > 1
                          ? sheet.characters.map((box) => (
                              <path
                                key={`${box.x},${box.y}`}
                                data-character=""
                                d={rectPath(box)}
                                fill="none"
                                stroke={TRACING_COLOR}
                                strokeOpacity={0.55}
                                vectorEffect="non-scaling-stroke"
                              />
                            ))
                          : null}
                        {drag || cut ? (
                          <path
                            data-frame=""
                            d={rectPath(drag ?? cut!.box)}
                            fill="none"
                            stroke={TRACING_COLOR}
                            strokeWidth={3}
                            strokeDasharray={drag ? '6 4' : undefined}
                            vectorEffect="non-scaling-stroke"
                          />
                        ) : null}
                      </svg>
                    </Box>
                  </>
                ) : (
                  <Flex justify="center" py={12}>
                    <Spinner aria-label={t('editor.tracingReading')} />
                  </Flex>
                )}
                <Text fontSize="xs" color="mutedForeground">
                  {t('editor.tracingPrivacy')}
                </Text>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer justifyContent="space-between">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                aria-label={t('editor.tracingOtherPicture')}
                style={{ display: 'none' }}
                onChange={(event) => {
                  const next = event.target.files?.[0]
                  event.target.value = ''
                  if (next) pickTracingImage(next)
                }}
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => fileInputRef.current?.click()}
              >
                {t('editor.tracingOtherPicture')}
              </Button>
              <Button
                ref={confirmRef}
                size="sm"
                disabled={!cut || hasFailed}
                loading={isSaving}
                onClick={() => void confirm()}
              >
                {t('editor.tracingConfirm')}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
