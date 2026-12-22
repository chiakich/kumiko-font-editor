import {
  Box,
  Button,
  Dialog,
  HStack,
  Input,
  Portal,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useMemo, useState } from 'react'
import { toaster } from '@/components/ui/toaster'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useTranslation } from 'react-i18next'
import type { FontData, GlyphData } from '@/domain'
import { createGlyphVariant } from '@/features/common/openTypeFeatures/utils/createDerivedGlyph'
import type { GlyphClass } from '@/lib/openTypeFeatures'
import { GlyphArtwork } from '@/features/common/glyphPreview/GlyphArtwork'

interface GlyphPickerProps {
  fontData: FontData
  isOpen: boolean
  // What the field currently holds; seeds the search.
  initialQuery: string
  onClose: () => void
  onPick: (glyphId: string) => void
  title?: string
  // Offered next to glyphs where a rule accepts a whole class.
  glyphClasses?: readonly GlyphClass[]
  onPickClass?: (classId: string) => void
  onOpenInEditor?: () => void
  onRemove?: () => void
}

const MAX_RESULTS = 24

const glyphChar = (glyph: GlyphData) => {
  const codePoint = Number.parseInt(glyph.unicodes?.[0] ?? '', 16)
  return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : null
}

// The base a variant hangs off: "comma.vert" → "comma".
const baseOf = (name: string) => name.split('.')[0] ?? name

function GlyphCell({
  glyph,
  fontData,
  emphasized,
  onPick,
}: {
  glyph: GlyphData
  fontData: FontData
  emphasized?: boolean
  onPick: (glyphId: string) => void
}) {
  return (
    <Stack
      as="button"
      gap={1}
      align="center"
      onClick={() => onPick(glyph.id)}
      cursor="pointer"
      width="72px"
    >
      <Box
        width="56px"
        height="56px"
        borderWidth={emphasized ? '2px' : '1px'}
        borderColor={emphasized ? 'yellow.400' : 'controlBorder'}
        borderRadius="md"
        bg="card"
        p={1}
        overflow="hidden"
      >
        <GlyphArtwork glyph={glyph} glyphMap={fontData.glyphs} />
      </Box>
      <Text
        fontSize="9px"
        fontFamily="mono"
        color={emphasized ? 'yellow.600' : 'mutedForeground'}
        lineClamp={1}
        maxW="72px"
      >
        {glyph.name ?? glyph.id}
      </Text>
    </Stack>
  )
}

// Search-first glyph picker for rule fields: unencoded glyphs (comma.vert,
// stylistic variants) cannot be typed, so they are chosen here. Variants that
// share the query's base come first — that is the suffix convention at work.
export function GlyphPickerPopover({
  fontData,
  isOpen,
  initialQuery,
  onClose,
  onPick,
  title,
  glyphClasses,
  onPickClass,
  onOpenInEditor,
  onRemove,
}: GlyphPickerProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState(initialQuery)
  const [variantSuffix, setVariantSuffix] = useState('')

  // The glyph the query names outright — the base a new variant copies from.
  const variantSource = useMemo(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      return null
    }
    if (fontData.glyphs[trimmed]) {
      return fontData.glyphs[trimmed]
    }
    const codePoints = [...trimmed]
    if (codePoints.length !== 1) {
      return null
    }
    const hex = codePoints[0]
      .codePointAt(0)!
      .toString(16)
      .toUpperCase()
      .padStart(4, '0')
    return (
      Object.values(fontData.glyphs).find(
        (glyph) => glyph.unicodes?.[0]?.toUpperCase() === hex
      ) ?? null
    )
  }, [fontData, query])
  const suffixText = variantSuffix.trim().replace(/^\./, '')
  const variantName = variantSource ? `${variantSource.id}.${suffixText}` : ''
  // The full name must satisfy the glyph-name grammar the copy action checks,
  // or the store will silently refuse to create the glyph.
  const canCreateVariant = Boolean(
    variantSource &&
    /^[A-Za-z0-9_.]+$/.test(suffixText) &&
    /^[A-Za-z_.][A-Za-z0-9_.-]*$/.test(variantName) &&
    !fontData.glyphs[variantName]
  )

  const { variants, matches } = useMemo(() => {
    const glyphs = Object.values(fontData.glyphs)
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) {
      return { variants: [], matches: glyphs.slice(0, MAX_RESULTS) }
    }
    const base = baseOf(trimmed)
    const variantList: GlyphData[] = []
    const matchList: GlyphData[] = []
    for (const glyph of glyphs) {
      const name = (glyph.name ?? glyph.id).toLowerCase()
      const char = glyphChar(glyph)
      const isMatch =
        name.includes(trimmed) ||
        (char !== null && char.toLowerCase() === trimmed) ||
        glyph.unicodes?.some((code) => code.toLowerCase() === trimmed)
      const isVariant =
        baseOf(name) === base || (char !== null && baseOf(name) === trimmed)
      if (isVariant) {
        variantList.push(glyph)
      } else if (isMatch) {
        matchList.push(glyph)
      }
      if (
        variantList.length >= MAX_RESULTS &&
        matchList.length >= MAX_RESULTS
      ) {
        break
      }
    }
    return {
      variants: variantList.slice(0, MAX_RESULTS),
      matches: matchList.slice(0, MAX_RESULTS),
    }
  }, [fontData, query])

  const classMatches = useMemo(() => {
    // The glyph a rule has now says nothing about the class to replace it with.
    const needle = query === initialQuery ? '' : query.trim().toLowerCase()
    return (glyphClasses ?? [])
      .filter(
        ({ name, glyphs }) =>
          !needle ||
          name.toLowerCase().includes(needle) ||
          glyphs.includes(query.trim())
      )
      .slice(0, MAX_RESULTS)
  }, [glyphClasses, initialQuery, query])

  const pick = (glyphId: string) => {
    onPick(glyphId)
    onClose()
  }

  const [isCreating, setIsCreating] = useState(false)
  const latestRef = useLatestRef({ isOpen, pick })
  const createVariant = async () => {
    if (!canCreateVariant || !variantSource || isCreating) {
      return
    }
    setIsCreating(true)
    const isCreated = await createGlyphVariant(
      variantSource.id,
      variantName
    ).catch((error: unknown) => {
      console.warn('Unable to copy the glyph.', error)
      return false
    })
    setIsCreating(false)
    if (!isCreated) {
      toaster.create({
        title: t('projectControl.glyphPickerVariantFailed'),
        type: 'error',
        duration: 3600,
        closable: true,
      })
    } else if (latestRef.current?.isOpen) {
      latestRef.current.pick(variantName)
    }
  }

  return (
    <Dialog.Root
      open={isOpen}
      size="md"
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
            <Dialog.Header>
              <Text textStyle="heading" fontSize="md">
                {title ?? t('projectControl.glyphPickerTitle')}
              </Text>
            </Dialog.Header>
            <Dialog.Body display="flex" flexDirection="column" gap={4}>
              <Input
                size="sm"
                fontFamily="mono"
                autoFocus
                onFocus={(event) => event.target.select()}
                value={query}
                placeholder={t('projectControl.glyphPickerPlaceholder')}
                onChange={(event) => setQuery(event.target.value)}
              />
              {variants.length > 0 ? (
                <Stack gap={2}>
                  <Text
                    fontSize="10px"
                    letterSpacing="0.1em"
                    fontFamily="mono"
                    color="yellow.600"
                  >
                    {t('projectControl.glyphPickerVariants')}
                  </Text>
                  <HStack gap={2} wrap="wrap">
                    {variants.map((glyph) => (
                      <GlyphCell
                        key={glyph.id}
                        glyph={glyph}
                        fontData={fontData}
                        emphasized={glyph.name !== baseOf(glyph.name ?? '')}
                        onPick={pick}
                      />
                    ))}
                  </HStack>
                </Stack>
              ) : null}
              <Stack gap={2}>
                <Text
                  fontSize="10px"
                  letterSpacing="0.1em"
                  fontFamily="mono"
                  color="mutedForeground"
                >
                  {t('projectControl.glyphPickerMatches', {
                    count: matches.length,
                  })}
                </Text>
                {matches.length === 0 && variants.length === 0 ? (
                  <Text fontSize="xs" color="mutedForeground">
                    {t('projectControl.glyphPickerEmpty')}
                  </Text>
                ) : (
                  <HStack gap={2} wrap="wrap">
                    {matches.map((glyph) => (
                      <GlyphCell
                        key={glyph.id}
                        glyph={glyph}
                        fontData={fontData}
                        onPick={pick}
                      />
                    ))}
                  </HStack>
                )}
              </Stack>
              {classMatches.length > 0 ? (
                <Stack gap={2}>
                  <Text fontSize="xs" color="mutedForeground">
                    {t('featureWorkspace.classesTitle')}
                  </Text>
                  <HStack gap={1} wrap="wrap">
                    {classMatches.map((glyphClass) => (
                      <Button
                        key={glyphClass.id}
                        size="2xs"
                        variant="outline"
                        fontFamily="mono"
                        onClick={() => {
                          onPickClass?.(glyphClass.id)
                          onClose()
                        }}
                      >
                        {glyphClass.name}（{glyphClass.glyphs.length}）
                      </Button>
                    ))}
                  </HStack>
                </Stack>
              ) : null}
              {variantSource ? (
                <HStack gap={2} wrap="wrap">
                  <Text fontSize="xs" color="mutedForeground">
                    {t('projectControl.glyphPickerCreateVariantFrom', {
                      glyph: variantSource.id,
                    })}
                  </Text>
                  <Text fontSize="xs" fontFamily="mono">
                    {variantSource.id}.
                  </Text>
                  <Input
                    size="2xs"
                    width="96px"
                    fontFamily="mono"
                    value={variantSuffix}
                    placeholder="vert"
                    aria-label={t('projectControl.glyphPickerVariantSuffix')}
                    onChange={(event) => setVariantSuffix(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        void createVariant()
                      }
                    }}
                  />
                  <Button
                    size="2xs"
                    variant="outline"
                    disabled={!canCreateVariant}
                    loading={isCreating}
                    onClick={() => void createVariant()}
                  >
                    {t('projectControl.glyphPickerCreateVariant')}
                  </Button>
                  {suffixText && fontData.glyphs[variantName] ? (
                    <Text fontSize="xs" color="orange.500">
                      {t('projectControl.glyphPickerVariantExists')}
                    </Text>
                  ) : null}
                </HStack>
              ) : null}
            </Dialog.Body>
            <Dialog.Footer>
              {onRemove ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    onRemove()
                    onClose()
                  }}
                >
                  {t('featureWorkspace.removeGlyph')}
                </Button>
              ) : null}
              {onOpenInEditor ? (
                <Button size="sm" variant="ghost" onClick={onOpenInEditor}>
                  {t('featureWorkspace.openInEditor')}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={onClose}>
                {t('glyphInspector.cancel')}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
