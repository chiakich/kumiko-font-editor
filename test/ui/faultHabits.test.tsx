// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { QualityCheckModal } from '@/features/common/qualityCheck/QualityCheckModal'
import {
  GlyphInsightContext,
  idleGlyphInsight,
} from '@/features/editor/insight/glyphInsight'
import { GlyphInsightCard } from '@/features/editor/rightPanel/components/GlyphInsightCard'
import { on } from '@/lib/curves/testOutlines'
import {
  loadProjectDraftMetadata,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const store = () => useStore.getState()

const layerOf = (id: string, isFaulty: boolean): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [
    {
      id: 'p',
      closed: true,
      nodes: [
        on(0, 0),
        on(600, 0),
        isFaulty ? on(600, 0) : on(600, 30),
        on(600, 60),
        on(0, 60),
      ].map((node, index) => ({ ...node, id: `n${index}` })),
    },
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 600, lsb: 0, rsb: 0 },
})

interface Font {
  count?: number
  faulty?: number
  isAloneInMaster?: boolean
}

const makeFont = ({
  count = 300,
  faulty = 45,
  isAloneInMaster = false,
}: Font): FontData => {
  const ids = Array.from({ length: count }, (_, index) => `g${index}`)
  const glyphs = ids.map((id, index): GlyphData => {
    const layers = [
      layerOf('light', index < faulty),
      ...(isAloneInMaster ? [layerOf('bold', false)] : []),
    ]
    return {
      id,
      name: id,
      activeLayerId: 'light',
      layerOrder: layers.map((layer) => layer.id),
      layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
    }
  })
  return {
    unitsPerEm: 1000,
    glyphOrder: ids,
    glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: 'Weight',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
      ],
      mappings: [],
    },
    sources: {
      light: { id: 'light', name: 'Light', location: { Weight: 0 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 100 } },
    },
  }
}

let projects = 0
const open = (font: Font = {}, changed: string[] = []) => {
  projects += 1
  const id = `habits-${projects}`
  act(() => {
    store().loadProjectState(id, 'P', makeFont(font))
    store().hydratePersistedLocalChanges(changed, [])
    store().setSelectedGlyphId('g0')
    store().setActiveMasterId('light')
  })
  return id
}

// What was ever to be seen, also for a moment.
const watch = (isSeen: () => boolean) => {
  const seen = { ever: false }
  const look = () => (seen.ever ||= isSeen())
  const observer = new MutationObserver(look)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  look()
  return seen
}
const evaluation = {
  glyphId: 'g0',
  glyphName: 'g0',
  character: '一',
  score: 0,
  reasons: [],
}
const showCard = () =>
  renderWithProviders(
    <GlyphInsightContext.Provider
      value={{ ...idleGlyphInsight, status: 'ready', evaluation }}
    >
      <GlyphInsightCard />
    </GlyphInsightContext.Provider>
  )
const isListed = () =>
  document.querySelector('[data-outline-mark-row]') !== null
const NOTE =
  '300 個字裡有 45 個「兩個點疊在一起」，應該是這套字的做法，所以沒有標。'

afterEach(() => {
  cleanup()
  act(() => store().closeProjectState())
})

it('says in the card what is not marked, and marks it when asked to', async () => {
  const id = open()
  const listed = watch(isListed)
  const good = watch(() => screen.queryByText('良好') !== null)
  showCard()
  expect(screen.getByRole('status')).toHaveTextContent('正在數')
  expect(await screen.findByText(NOTE)).toBeInTheDocument()
  expect([listed.ever, good.ever]).toEqual([false, false])

  await userEvent.click(screen.getByRole('button', { name: '還是要標出來' }))
  expect(isListed()).toBe(true)
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

  // The next day.
  cleanup()
  act(() => store().closeProjectState())
  const other = open()
  expect(other).not.toBe(id)
  act(() => {
    store().loadProjectState(id, 'P', makeFont({}))
    store().setSelectedGlyphId('g0')
  })
  showCard()
  await waitFor(() => expect(isListed()).toBe(true))
  await userEvent.click(screen.getByRole('button', { name: '不用標了' }))
  expect(isListed()).toBe(false)
  expect(screen.getByText(NOTE)).toBeInTheDocument()
})

it('marks at once in a small font', () => {
  open({ count: 100 })
  showCard()
  expect(isListed()).toBe(true)
  expect(screen.queryByRole('status')).toBeNull()
})

it('does not take the slips of one person for a habit', async () => {
  const changed = Array.from({ length: 45 }, (_, index) => `g${index}`)
  open({}, changed)
  showCard()
  await waitFor(() => expect(isListed()).toBe(true))
  expect(screen.queryByRole('button', { name: '還是要標出來' })).toBeNull()
})

it('counts only what all masters have', async () => {
  open({ isAloneInMaster: true })
  const { listHabitKindsOfFont } =
    await import('@/features/common/qualityCheck/wholeFont')
  const kinds = await listHabitKindsOfFont(store().fontData!, [])
  expect(kinds).toHaveLength(300)
  expect(kinds.flat()).toEqual([])
})

it('counts glyphs that are not loaded, and again after an edit', async () => {
  const projectId = 'habits-saved'
  await saveProjectDraft({
    id: projectId,
    title: 'T',
    lastModified: 2,
    createdAt: 1,
    updatedAt: 2,
    sourceName: 'T',
    sourceType: 'local',
    githubSource: null,
    fontData: makeFont({}),
    projectMetadata: null,
    projectSourceData: null,
    projectSourceFormat: 'designspace',
    projectRoundTripFormat: null,
  } as unknown as Parameters<typeof saveProjectDraft>[0])
  const draft = await loadProjectDraftMetadata(projectId)
  act(() => store().loadProjectState(projectId, 'T', draft!.fontData!))
  expect(store().fontData!.glyphs.g0!.layers?.light?.paths ?? []).toEqual([])
  const { listHabitKindsOfFont } =
    await import('@/features/common/qualityCheck/wholeFont')
  const countNow = async () =>
    (await listHabitKindsOfFont(store().fontData!, [])).flat().length
  expect(await countNow()).toBe(45)

  act(() =>
    useStore.setState((state) => ({
      ...state,
      fontData: {
        ...state.fontData!,
        glyphs: {
          ...state.fontData!.glyphs,
          g0: makeFont({ faulty: 0 }).glyphs.g0!,
        },
      },
    }))
  )
  expect(await countNow()).toBe(44)
})

it('does not flood the first quality check of a font', async () => {
  open()
  const flooded = watch(() => screen.queryAllByText(/組相鄰重複點/).length > 0)
  const empty = watch(
    () =>
      screen.queryByRole('status') !== null &&
      screen.queryByText('目前沒有 lint 警告') !== null
  )
  renderWithProviders(
    <QualityCheckModal isOpen onClose={() => {}} initialScope="font" />
  )
  await waitFor(() =>
    expect(screen.queryAllByText(/正在數/).length).toBeGreaterThan(0)
  )
  expect(empty.ever).toBe(false)
  expect(await screen.findByText(NOTE)).toBeInTheDocument()
  expect(flooded.ever).toBe(false)

  await userEvent.click(screen.getByRole('button', { name: '還是要標出來' }))
  await waitFor(() => expect(flooded.ever).toBe(true))
  expect(screen.getByText(/還是照樣標出來/)).toBeInTheDocument()
})

it('says nothing of a habit that the checked glyphs do not have', async () => {
  open()
  showCard()
  expect(await screen.findByText(NOTE)).toBeInTheDocument()
  cleanup()
  renderWithProviders(
    <QualityCheckModal
      isOpen
      onClose={() => {}}
      mode="selected"
      selectedGlyphIds={['g100']}
    />
  )
  expect(await screen.findByText('目前沒有 lint 警告')).toBeInTheDocument()
  expect(screen.queryByText(NOTE)).toBeNull()
})
