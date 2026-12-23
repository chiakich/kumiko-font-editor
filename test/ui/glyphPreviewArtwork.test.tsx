// @vitest-environment happy-dom

import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { GlyphPreviewArtwork } from '@/features/common/glyphPreview/GlyphPreview'
import {
  extensionHanStack,
  glyphStack,
  isExtensionHan,
} from '@/design/typography'
import { renderWithProviders } from './renderWithProviders'

const renderEmptyGlyph = (character: string) => {
  const unicode = character.codePointAt(0)!.toString(16).toUpperCase()
  const glyph = {
    id: `u${unicode}`,
    name: `u${unicode}`,
    unicodes: [unicode],
    layers: {},
    layerOrder: [],
  } as unknown as GlyphData
  renderWithProviders(<GlyphPreviewArtwork glyph={glyph} preview={null} />)
  // happy-dom does not resolve the theme's variables, so read the rules.
  const [className] = [...screen.getByText(character).classList].slice(-1)
  const css = [...document.querySelectorAll('style')]
    .flatMap((style) => [...(style.sheet?.cssRules ?? [])])
    .map((rule) => rule.cssText)
    .filter((text) => text.includes(`.${className}`))
    .join('\n')
  return {
    size: css.match(/font-size:\s*([^;}]+)/)?.[1].trim(),
    family: css.match(/font-family:\s*([^;}]+)/)?.[1].trim(),
  }
}

it('shows an extension character as large as any other, in the extension fonts', () => {
  const basic = renderEmptyGlyph('一')
  const extension = renderEmptyGlyph('\u{323B0}')
  expect(basic.size).toContain('6xl')
  expect(extension.size).toBe(basic.size)
  expect(basic.family).toBeUndefined()
  expect(extension.family).toContain('extension')
})

it('tells extension Han from other characters', () => {
  expect(['\u{20000}', '\u{2EBF0}', '\u{323B0}'].every(isExtensionHan)).toBe(
    true
  )
  expect(
    ['一', '㐀', 'A', '\u{1F600}', '\u{F0000}', ''].some(isExtensionHan)
  ).toBe(false)
})

it('tries the installed fonts after Noto, and only for extension Han', () => {
  const families = extensionHanStack.split(', ')
  const installed = [
    '"Plangothic P1"',
    '"Plangothic P2"',
    '"Jigmo"',
    '"Jigmo2"',
    '"Jigmo3"',
  ]
  expect(families.slice(-6)).toEqual([...installed, 'sans-serif'])
  // Its blank missing-character glyph would hide that no font has the character.
  expect(extensionHanStack).not.toContain('PingFang')
  expect(installed.some((family) => glyphStack.includes(family))).toBe(false)
})
