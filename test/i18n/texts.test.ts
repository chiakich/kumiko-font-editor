import { expect, it } from 'vitest'
import i18n, { resources, supportedLanguages } from '@/i18n'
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

it.each(supportedLanguages)(
  'names buttons and tabs by their own text in %s',
  (language) => {
    const texts = JSON.stringify(resources[language].translation)
    const t = i18n.getFixedT(language)
    const named = [...texts.matchAll(/\$t\(([\w.]+)\)/g)].map(([, key]) => key!)
    expect(named.filter((key) => !i18n.exists(key, { lng: language }))).toEqual(
      []
    )
    expect(t('projectUpdates.conflictDescription')).toContain(
      t('projectBar.saveFailed')
    )
    expect(t('featureWorkspace.kernVerticalHint')).toContain(
      t('projectControl.shapingVertical')
    )
  }
)

it.each(['common/fontExport', 'home'])(
  'writes no Chinese into the code of %s',
  (folder) => {
    const written = Object.entries(sources)
      .filter(([file]) => file.startsWith(`/src/features/${folder}/`))
      .flatMap(([file, code]) =>
        code
          .split('\n')
          .filter((line) => /\p{Script=Han}/u.test(line))
          .filter((line) => !/^\s*(\/\/|\/?\*|\{\/\*)/.test(line))
          .map((line) => `${file}: ${line.trim()}`)
      )
    expect(written).toEqual([])
  }
)

it.each([
  ['zh-TW', zh],
  ['en', en],
])('has a text for everything the outline check can say in %s', (_, texts) => {
  const code = sources['/src/lib/qualityCheck/qualityLint.ts']!
  const keys = [...code.matchAll(/text(?:Key:|: \{\s*key:)\s*'(\w+)'/g)].map(
    ([, key]) => key!
  )
  expect(keys.length).toBeGreaterThan(15)
  const { issue, issueGroup } = texts.qualityCheck
  expect(Object.keys(issue).sort()).toEqual([...new Set(keys)].sort())
  const groups = [...code.matchAll(/group: '(\w+)'/g)].map(([, name]) => name!)
  expect(Object.keys(issueGroup)).toEqual(
    expect.arrayContaining([...new Set(groups)])
  )
})

it('counts one thing as one in English', () => {
  const t = i18n.getFixedT('en')
  const keys = [
    'editor.insight.suggestions',
    'editor.selectedPoints',
    'featureWorkspace.kernPairCount',
    'qualityCheck.summary.glyphCount',
    'qualityCheck.structure.outlierCount',
    'qualityCheck.structure.moreSuspects',
    'projectControl.shapingGlyphCount',
  ]
  expect(keys.map((key) => t(key, { count: 1 }))).toEqual([
    '1 hint',
    '1 point',
    '1 pair',
    '1 glyph',
    '1 stands out',
    '1 more is not shown.',
    '1 glyph',
  ])
})
