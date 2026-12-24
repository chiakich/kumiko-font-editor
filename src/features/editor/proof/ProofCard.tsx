import {
  Box,
  Button,
  chakra,
  Flex,
  HStack,
  IconButton,
  Input,
  SimpleGrid,
  Text,
} from '@chakra-ui/react'
import {
  HalfMoon,
  NavArrowDown,
  NavArrowUp,
  Shuffle,
  SunLight,
} from 'iconoir-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import { isComposing } from '@/features/editor/comments/isComposing'
import { getProofCharacter } from '@/features/editor/proof/proofNeighbours'
import {
  BLOCK_CELL,
  createProofScene,
  PROOF_LINES,
  type ProofCanvases,
  type ProofLineId,
} from '@/features/editor/proof/proofScene'
import { useProofNeighbours } from '@/features/editor/proof/useProofNeighbours'
import { useResolvedColorMode } from '@/lib/preferences/colorMode'
import { loadProofText, saveProofText } from '@/lib/preferences/proofText'
import { createStoredFlag } from '@/lib/preferences/storedFlag'
import { useStore } from '@/store'

const opened = createStoredFlag('kumiko.app.proofOpen.v1')
const reversed = createStoredFlag('kumiko.app.proofReversed.v1')

const MAX_TEXT = 200
const MAX_LISTED = 8

function ProofContents({ glyphId }: { glyphId: string }) {
  const { t } = useTranslation()
  const isOpen = opened.useFlag()
  const isReversed = reversed.useFlag()
  const isDark = (useResolvedColorMode() === 'dark') !== isReversed
  const projectId = useStore((state) => state.projectId)
  const [text, setText] = useState(() => loadProofText(projectId))
  const [typed, setTyped] = useState(text)
  const [missing, setMissing] = useState<string[]>([])
  const { neighbourIds, isReady, canChange, shuffle, replace } =
    useProofNeighbours(glyphId)
  const canvasesRef = useRef<ProofCanvases>({ block: null, lines: {} })
  const sceneRef = useRef<ReturnType<typeof createProofScene>>(null)

  useEffect(() => {
    const scene = createProofScene(canvasesRef.current, setMissing)
    sceneRef.current = scene
    return () => {
      scene.stop()
      sceneRef.current = null
    }
  }, [])
  useEffect(() => {
    // Also when a pane that was hidden has its width again.
    const observer = new ResizeObserver(() => sceneRef.current?.resize())
    const { block, lines } = canvasesRef.current
    for (const canvas of [block, ...Object.values(lines)]) {
      if (canvas) observer.observe(canvas)
    }
    return () => observer.disconnect()
  }, [isOpen])
  useEffect(() => {
    sceneRef.current?.show({ glyphId, neighbourIds, text, isDark })
  }, [glyphId, isDark, isOpen, neighbourIds, text])

  const line = (id: ProofLineId) => {
    const { rowHeight, rows } = PROOF_LINES.find((item) => item.id === id)!
    return (
      <chakra.canvas
        ref={(canvas: HTMLCanvasElement | null) => {
          canvasesRef.current.lines[id] = canvas
        }}
        data-proof-line={id}
        aria-hidden="true"
        display="block"
        w="100%"
        style={{ height: rowHeight * rows }}
      />
    )
  }
  const changeText = (next: string) => {
    setText(next)
    saveProofText(projectId, next)
  }
  const nameOf = (id: string) => {
    const glyph = useStore.getState().fontData?.glyphs[id]
    return (glyph && getProofCharacter(glyph)) ?? id
  }
  const paper = {
    borderRadius: 'sm',
    border: '1px solid',
    borderColor: 'controlBorder',
    bg: isDark ? '#080B0D' : '#FFFFFF',
  }
  const colorLabel = t(
    isDark ? 'editor.proof.darkOnLight' : 'editor.proof.lightOnDark'
  )

  return (
    <Box>
      <HStack gap={2} minH={11}>
        <Button
          size="xs"
          h={9}
          px={2}
          ml={-2}
          flex="1"
          minW={0}
          justifyContent="flex-start"
          variant="ghost"
          fontWeight="900"
          fontSize="sm"
          aria-expanded={isOpen}
          title={t('editor.proof.hint')}
          onClick={() => opened.set(!isOpen)}
        >
          {t('editor.proof.title')}
          {isOpen ? (
            <NavArrowDown width={16} height={16} aria-hidden="true" />
          ) : (
            <>
              <NavArrowUp width={16} height={16} aria-hidden="true" />
              <Box flex="1" minW={0} px={1} {...paper}>
                {line('medium')}
              </Box>
            </>
          )}
        </Button>
        {isOpen ? (
          <Tooltip content={colorLabel}>
            <IconButton
              size="xs"
              boxSize={8}
              variant="ghost"
              aria-label={colorLabel}
              onClick={() => reversed.set(!isReversed)}
            >
              {isDark ? (
                <SunLight width={16} height={16} aria-hidden="true" />
              ) : (
                <HalfMoon width={16} height={16} aria-hidden="true" />
              )}
            </IconButton>
          </Tooltip>
        ) : null}
      </HStack>
      {isOpen ? (
        <Box pb={2} maxW="560px">
          <Box p={2} {...paper}>
            <Flex gap={3}>
              <Box
                position="relative"
                flexShrink={0}
                boxSize={`${BLOCK_CELL * 3}px`}
              >
                <chakra.canvas
                  ref={(canvas: HTMLCanvasElement | null) => {
                    canvasesRef.current.block = canvas
                  }}
                  data-proof-block=""
                  aria-hidden="true"
                  display="block"
                  boxSize="100%"
                />
                {neighbourIds.length > 0 ? (
                  <SimpleGrid columns={3} position="absolute" inset={0}>
                    {[0, 1, 2, 3, null, 4, 5, 6, 7].map((slot) =>
                      slot === null ? (
                        <Box key="glyph" />
                      ) : (
                        <chakra.button
                          key={slot}
                          type="button"
                          cursor="pointer"
                          borderRadius="xs"
                          _hover={{ bg: 'blue.500/25' }}
                          _disabled={{ cursor: 'default', bg: 'transparent' }}
                          disabled={!canChange}
                          aria-label={t('editor.proof.replace', {
                            character: nameOf(neighbourIds[slot]!),
                          })}
                          title={
                            canChange
                              ? t('editor.proof.replaceHint')
                              : undefined
                          }
                          onClick={() => replace(slot)}
                        />
                      )
                    )}
                  </SimpleGrid>
                ) : null}
              </Box>
              <Box flex="1" minW={0}>
                {line('small')}
              </Box>
            </Flex>
            <Box mt={1}>{line('medium')}</Box>
            {line('large')}
          </Box>
          {isReady && neighbourIds.length === 0 ? (
            <Text mt={1} fontSize="xs" color="mutedForeground">
              {t('editor.proof.noNeighbours')}
            </Text>
          ) : null}
          <HStack mt={2} gap={1}>
            <Input
              size="xs"
              h={8}
              value={typed}
              maxLength={MAX_TEXT}
              placeholder={t('editor.proof.ownTextPlaceholder')}
              aria-label={t('editor.proof.ownText')}
              onChange={({ target, nativeEvent }) => {
                setTyped(target.value)
                // Half a character is not one that the font lacks.
                if (!(nativeEvent as InputEvent).isComposing) {
                  changeText(target.value)
                }
              }}
              onCompositionEnd={({ currentTarget }) =>
                changeText(currentTarget.value)
              }
              onKeyDown={(event) => {
                if (
                  (event.key === 'Enter' || event.key === 'Escape') &&
                  !isComposing(event)
                ) {
                  // Nothing else is closed by the same key.
                  event.stopPropagation()
                  event.currentTarget.blur()
                }
              }}
            />
            <Tooltip content={t('editor.proof.shuffle')}>
              <IconButton
                size="xs"
                boxSize={8}
                variant="ghost"
                aria-label={t('editor.proof.shuffle')}
                disabled={!canChange}
                onClick={shuffle}
              >
                <Shuffle width={16} height={16} aria-hidden="true" />
              </IconButton>
            </Tooltip>
          </HStack>
          {missing.length > 0 ? (
            <Text mt={1} fontSize="xs" color="mutedForeground">
              {t('editor.proof.missing', {
                characters: missing.slice(0, MAX_LISTED).join('、'),
              })}
            </Text>
          ) : null}
        </Box>
      ) : null}
    </Box>
  )
}

export function ProofCard() {
  const { t } = useTranslation()
  const projectId = useStore((state) => state.projectId)
  const glyphId = useStore((state) => {
    const id =
      state.editorGlyphIds[state.editorActiveGlyphIndex] ??
      state.selectedGlyphId
    return id && state.fontData?.glyphs[id] ? id : null
  })
  if (!glyphId) return null

  return (
    <Box
      as="section"
      aria-label={t('editor.proof.title')}
      data-proof-card=""
      flexShrink={0}
      maxH="65%"
      overflowY="auto"
      px={4}
      bg="card"
      borderTopWidth="1px"
      borderColor="controlBorder"
    >
      <ProofContents key={projectId} glyphId={glyphId} />
    </Box>
  )
}
