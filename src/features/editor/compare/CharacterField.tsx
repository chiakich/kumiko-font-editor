import { Input } from '@chakra-ui/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { getCharacterFont } from '@/design/typography'
import { isComposing } from '@/features/editor/comments/isComposing'
import { compareWith } from '@/features/editor/compare/compareStore'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
import { unicodeHexToCharacter } from '@/lib/project/unicode'
import { useStore } from '@/store'

const findGlyph = (character: string) => {
  const glyphs = Object.values(useStore.getState().fontData?.glyphs ?? {})
  return (
    glyphs.find((glyph) => getGlyphCharacter(glyph) === character) ??
    glyphs.find((glyph) =>
      getGlyphUnicodes(glyph).some(
        (hex) => unicodeHexToCharacter(hex) === character
      )
    )
  )
}

// Without what only chooses a form, and with accents that belong to a letter.
const lastCharacterOf = (value: string) => {
  const text = value.trim().replace(/\p{Variation_Selector}/gu, '')
  return Array.from(/\p{M}$/u.test(text) ? text.normalize('NFC') : text).at(-1)
}

export function CharacterField({
  glyph,
  onMissing,
}: {
  glyph: GlyphData | null
  onMissing: (character: string | null) => void
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  // What is typed and not yet a character of the font.
  const [draft, setDraft] = useState<string | null>(null)
  const label = glyph ? (getGlyphCharacter(glyph) ?? glyph.name) : ''
  const isName = Array.from(label).length > 1

  const clearDraft = () => {
    setDraft(null)
    onMissing(null)
  }

  const pick = (value: string) => {
    const character = lastCharacterOf(value)
    const found = character ? findGlyph(character) : undefined
    if (found) {
      clearDraft()
      compareWith(found.id)
    } else {
      setDraft(value)
      onMissing(character ?? null)
    }
  }

  // The next character takes the place of this one.
  useEffect(() => {
    const input = inputRef.current
    if (input && document.activeElement === input) input.select()
  }, [label])

  return (
    <Input
      ref={inputRef}
      size="xs"
      h={8}
      w={isName ? 20 : 11}
      px={1}
      textAlign="center"
      // Smaller text makes iOS zoom in.
      fontSize="16px"
      fontFamily={getCharacterFont(label, 'glyph')}
      color="white"
      bg="whiteAlpha.200"
      aria-label={t('editor.compare.character')}
      title={t('editor.compare.characterHint')}
      placeholder={t('editor.compare.placeholder')}
      autoFocus={!glyph}
      autoComplete="off"
      value={draft ?? label}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const { value } = event.target
        if ((event.nativeEvent as InputEvent).isComposing) setDraft(value)
        else pick(value)
      }}
      onCompositionEnd={(event) => pick(event.currentTarget.value)}
      onBlur={clearDraft}
      onKeyDown={(event) => {
        if (isComposing(event)) return
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.stopPropagation()
          event.currentTarget.blur()
        }
      }}
    />
  )
}
