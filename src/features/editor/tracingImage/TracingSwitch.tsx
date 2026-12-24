import {
  Box,
  Button,
  HStack,
  Popover,
  Portal,
  Slider,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DockSettingsButton,
  DockSwitch,
} from '@/features/editor/windows/DockSwitch'
import {
  pickTracingImage,
  removeTracingImage,
  setTracingOpacity,
  setTracingVisible,
  startAdjusting,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'

export function TracingSwitch() {
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const hasImage = useTracingImageStore((state) => state.record !== null)
  const hasSheet = useTracingImageStore((state) => state.sheet !== null)
  const isVisible = useTracingImageStore((state) => state.isVisible)
  const opacity = useTracingImageStore((state) => state.opacity)
  const percent = Math.round(opacity * 100)

  const choosePicture = () => {
    if (hasSheet) pickTracingImage(null)
    else fileInputRef.current?.click()
  }
  const addLabel = t(hasSheet ? 'editor.tracingFromSheet' : 'editor.tracingAdd')

  return (
    <>
      <DockSwitch
        label={t('editor.dock.tracing')}
        hint={hasImage ? t('editor.tracingVisible') : addLabel}
        isOn={hasImage && isVisible}
        onClick={() =>
          hasImage ? setTracingVisible(!isVisible) : choosePicture()
        }
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        aria-label={t('editor.tracingAdd')}
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) pickTracingImage(file)
        }}
      />
      {hasImage ? (
        <Popover.Root
          open={isOpen}
          positioning={{ placement: 'top' }}
          onOpenChange={(details) => setIsOpen(details.open)}
        >
          <Popover.Trigger asChild>
            <DockSettingsButton label={t('editor.tracingSettings')} />
          </Popover.Trigger>
          <Portal>
            <Popover.Positioner>
              <Popover.Content bg="background" borderColor="border" w="240px">
                <Popover.Body>
                  <Stack gap={3}>
                    <Box>
                      <HStack justify="space-between" mb={1}>
                        <Text fontSize="sm" fontWeight="700">
                          {t('editor.tracingOpacity')}
                        </Text>
                        <Text fontSize="xs" color="mutedForeground">
                          {percent}%
                        </Text>
                      </HStack>
                      <Slider.Root
                        min={5}
                        max={100}
                        step={5}
                        value={[percent]}
                        aria-label={[t('editor.tracingOpacity')]}
                        onValueChange={(details) =>
                          setTracingOpacity((details.value[0] ?? 100) / 100)
                        }
                      >
                        <Slider.Control>
                          <Slider.Track bg="muted">
                            <Slider.Range bg="primary" />
                          </Slider.Track>
                          <Slider.Thumb index={0} />
                        </Slider.Control>
                      </Slider.Root>
                    </Box>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setIsOpen(false)
                        startAdjusting()
                      }}
                    >
                      {t('editor.tracingAdjust')}
                    </Button>
                    <HStack>
                      <Button
                        size="sm"
                        flex="1"
                        variant="ghost"
                        onClick={() => {
                          setIsOpen(false)
                          choosePicture()
                        }}
                      >
                        {t('editor.tracingReplace')}
                      </Button>
                      <Button
                        size="sm"
                        flex="1"
                        variant="ghost"
                        onClick={() => {
                          setIsOpen(false)
                          removeTracingImage()
                        }}
                      >
                        {t('editor.tracingRemove')}
                      </Button>
                    </HStack>
                  </Stack>
                </Popover.Body>
              </Popover.Content>
            </Popover.Positioner>
          </Portal>
        </Popover.Root>
      ) : null}
    </>
  )
}
