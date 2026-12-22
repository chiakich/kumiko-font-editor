// @vitest-environment happy-dom
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { FeatureRuleList } from '@/features/common/openTypeFeatures/components/rules/FeatureRuleList'
import {
  createFeature,
  deleteFeature,
} from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import type { OpenTypeFeaturesState, Rule } from '@/lib/openTypeFeatures'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures/defaults'
import { setRawFeatureTextSource } from '@/lib/openTypeFeatures/featureSourceSections'
import { validateFeatures } from '@/lib/openTypeFeatures/validateFeatures'
import { listWorkspaceFeatures } from '@/features/featureWorkspace/workspaceFeatureModel'
import { generateFea } from '@/lib/openTypeFeatures/generateFea'
import { makeFontData } from '../openTypeFeatures/openTypeFeatureTestHelpers'
import { renderWithProviders } from './renderWithProviders'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

const fontData = makeFontData([
  { name: 'a', unicode: '0061' },
  { name: 'f', unicode: '0066' },
  { name: 'i', unicode: '0069' },
  'a.ss01',
  'f_i',
])
const meta: Rule['meta'] = { origin: 'manual' }

const makeState = (
  tag: string,
  rules: Rule[] = [],
  editable = true
): OpenTypeFeaturesState => {
  const { state } = createFeature(createEmptyOpenTypeFeaturesState(), tag)!
  return {
    ...state,
    glyphClasses: [
      { id: 'c1', name: '@small', glyphs: ['a', 'i'], origin: 'manual' },
    ],
    features: state.features.map((feature) => ({
      ...feature,
      entries: [
        { id: 'e1', script: 'DFLT', language: 'dflt', lookupIds: ['l1'] },
      ],
    })),
    lookups: [
      {
        id: 'l1',
        name: 'l1',
        table: 'GSUB',
        lookupType: 'singleSubst',
        lookupFlag: {},
        rules,
        editable,
        origin: 'manual',
      },
    ],
  }
}

const renderList = (initial: OpenTypeFeaturesState) => {
  const latest = { state: initial }
  function Host() {
    const [state, setState] = useState(initial)
    latest.state = state
    return (
      <FeatureRuleList
        feature={state.features[0]}
        fontData={fontData}
        state={state}
        onStateChange={setState}
      />
    )
  }
  renderWithProviders(<Host />)
  return latest
}
const rulesOf = ({ state }: { state: OpenTypeFeaturesState }) =>
  state.lookups.flatMap((lookup) => lookup.rules)

it('builds a substitution by choosing glyphs, then deletes it', async () => {
  const user = userEvent.setup()
  const latest = renderList(makeState('ss01'))
  expect(screen.queryByText('＋ 連字規則')).not.toBeInTheDocument()

  await user.click(screen.getByText('＋ 替換規則'))
  await user.click(screen.getByRole('button', { name: '目標：選字形' }))
  await user.type(screen.getByRole('textbox'), 'a')
  await user.click(await screen.findByText('a.ss01'))
  await user.click(await screen.findByRole('button', { name: '目標：a.ss01' }))
  await user.click(await screen.findByRole('button', { name: '@small（2）' }))
  expect(rulesOf(latest)).toMatchObject([
    { target: { kind: 'class', classId: 'c1' }, replacement: '' },
  ])

  await user.click(screen.getByRole('button', { name: '刪除規則' }))
  expect(rulesOf(latest)).toEqual([])
})

it('adds and removes parts of a ligature', async () => {
  const user = userEvent.setup()
  const latest = renderList(
    makeState('liga', [
      {
        id: 'r1',
        kind: 'ligatureSubstitution',
        components: ['f', 'i'],
        replacement: 'f_i',
        meta,
      },
    ])
  )
  await user.click(screen.getByRole('button', { name: '組成字形：i' }))
  await user.click(await screen.findByText('從規則移除'))
  expect(rulesOf(latest)).toMatchObject([{ components: ['f'] }])
})

it('edits spacing and keeps the value when the text is no number', async () => {
  const user = userEvent.setup()
  const latest = renderList(
    makeState('palt', [
      {
        id: 'r1',
        kind: 'singlePositioning',
        target: { kind: 'glyph', glyph: 'a' },
        value: { xPlacement: -20, xAdvance: -40 },
        meta,
      },
    ])
  )
  const width = () => screen.getByRole('textbox', { name: '字寬' })
  await user.clear(width())
  await user.type(width(), '-60{Enter}')
  expect(rulesOf(latest)).toMatchObject([
    { value: { xPlacement: -20, xAdvance: -60 } },
  ])
  await user.clear(width())
  await user.type(width(), 'x{Enter}')
  expect(width()).toHaveValue('-60')
})

it('shows what a contextual rule does and offers no editing', () => {
  const base = makeState('calt', [
    {
      id: 'r1',
      kind: 'contextualSubstitution',
      mode: 'chaining',
      backtrack: [{ kind: 'glyph', glyph: 'f' }],
      input: [
        { selector: { kind: 'glyph', glyph: 'a' }, lookupIds: ['nested'] },
      ],
      lookahead: [],
      meta,
    },
  ])
  renderList({
    ...base,
    lookups: [
      { ...base.lookups[0], editable: false },
      {
        ...base.lookups[0],
        id: 'nested',
        rules: [
          {
            id: 'n1',
            kind: 'singleSubstitution',
            target: { kind: 'class', classId: 'c1' },
            replacement: 'a.ss01',
            meta,
          },
        ],
      },
    ],
  })
  expect(
    screen
      .getAllByRole('button', { name: /：/ })
      .map((tile) => tile.getAttribute('aria-label'))
  ).toEqual(['前一個字形：f', '目標：a', '替換為：a.ss01'])
  expect(screen.queryByRole('button', { name: '刪除規則' })).toBeNull()
})

it('builds a contextual rule from its neighbours and its replacement', async () => {
  const user = userEvent.setup()
  const state = makeState('calt')
  const latest = renderList(state)
  const choose = async (label: string, glyph: string) => {
    await user.click(await screen.findByRole('button', { name: label }))
    await user.clear(screen.getByRole('textbox'))
    await user.type(screen.getByRole('textbox'), glyph)
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getAllByText(glyph).at(-1)!)
  }
  await user.click(screen.getByText('＋ 看前後文規則'))
  await choose('目標：選字形', 'a')
  await choose('替換為：選字形', 'a.ss01')
  await choose('前一個字形・加一個：選字形', 'f')
  expect(
    await screen.findByRole('button', { name: '替換為：a.ss01' })
  ).toBeInTheDocument()
  expect(generateFea(latest.state).text).toMatch(/sub f a' lookup \S+;/)
})

it('finds rules by the character they are for', async () => {
  const user = userEvent.setup()
  const single = (id: string, glyph: string): Rule => ({
    id,
    kind: 'singleSubstitution',
    target: { kind: 'glyph', glyph },
    replacement: 'a.ss01',
    meta,
  })
  renderList(
    makeState(
      'salt',
      Array.from({ length: 13 }, (_, index) =>
        single(`r${index}`, index === 3 ? 'i' : 'f')
      )
    )
  )
  await user.type(screen.getByRole('searchbox'), 'i')
  expect(screen.getAllByRole('button', { name: /^目標：/ })).toHaveLength(1)
})

it('deletes an empty feature but keeps the others', () => {
  const state = makeState('ss01')
  const two = createFeature(state, 'ss02')!
  expect(
    deleteFeature(two.state, two.featureId).features.map(({ tag }) => tag)
  ).toEqual(['ss01'])
})

it('keeps source text that is still exported when an empty feature goes', () => {
  const raw = setRawFeatureTextSource(
    createEmptyOpenTypeFeaturesState(),
    'feature calt { sub a by f; language DEU exclude_dflt; } calt;'
  )
  const added = createFeature(raw, 'calt')!
  const next = deleteFeature(added.state, added.featureId)
  expect(next.features).toEqual([])
  expect(generateFea(next).text).toContain('feature calt')
})

it('leaves an unfinished rule out of the font and marks it', () => {
  const state = makeState('ccmp', [
    {
      id: 'split',
      kind: 'multipleSubstitution',
      target: 'f_i',
      replacement: [],
      meta,
    },
  ])
  renderList(state)
  expect(screen.getByText('未完成，不會收進字型')).toBeInTheDocument()
  expect(generateFea(state).text).not.toContain('sub f_i')
  expect(
    validateFeatures(state, fontData).filter(
      ({ severity }) => severity === 'error'
    )
  ).toEqual([])
  expect(listWorkspaceFeatures(state, [])[0].diagnosticsCount).toBe(1)
})

it('keeps the filter while it is in use', async () => {
  const user = userEvent.setup()
  renderList(
    makeState(
      'salt',
      Array.from({ length: 12 }, (_, index) => ({
        id: `r${index}`,
        kind: 'singleSubstitution',
        target: { kind: 'glyph', glyph: index === 3 ? 'i' : 'f' },
        replacement: 'a.ss01',
        meta,
      }))
    )
  )
  await user.type(screen.getByRole('searchbox'), 'i')
  await user.click(screen.getByRole('button', { name: '刪除規則' }))
  await user.clear(screen.getByRole('searchbox'))
  expect(screen.getAllByRole('button', { name: /^目標：/ })).toHaveLength(11)
})
