import { expect, it } from 'vitest'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh-TW.json'

const sources = import.meta.glob<string>('/src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const listKeys = (texts: object, start = ''): string[] =>
  Object.entries(texts).flatMap(([name, value]) =>
    typeof value === 'object'
      ? [start + name, ...listKeys(value, `${start}${name}.`)]
      : [start + name.replace(/_(one|other)$/, '')]
  )

it.each([
  ['zh-TW', zh],
  ['en', en],
])('has every text that the code asks for in %s', (_, texts) => {
  const keys = new Set(listKeys(texts))
  const names = Object.keys(texts).join('|')
  const isKey = new RegExp(`['"]((?:${names})(?:\\.[\\w-]+)+)['"]`, 'g')
  const missing = Object.entries(sources).flatMap(([file, code]) =>
    [...code.matchAll(isKey)]
      .map(([, key]) => key!)
      .filter((key) => !keys.has(key))
      .map((key) => `${file}: ${key}`)
  )
  expect(missing).toEqual([])
})
