// @vitest-environment happy-dom
import 'fake-indexeddb/auto'

import { renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { FontSettingsModal } from '@/features/common/projectControl/FontSettingsModal'
import { saveFontSettings } from '@/features/common/projectControl/fontSettings/utils/saveFontSettings'
import { useCloseProjectWithDraftSave } from '@/features/fontOverview/hooks/useCloseProjectWithDraftSave'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometry,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

vi.setConfig({ testTimeout: 30_000 })

const afterSave = vi.hoisted(() => ({ run: () => {} }))
vi.mock('@/lib/project/draftSaveWorkerClient', async () => {
  const { saveDraftSnapshot } = await import('@/lib/project/draftSave')
  return {
    saveDraftSnapshotInWorker: async (
      input: Parameters<typeof saveDraftSnapshot>[0]
    ) => {
      await saveDraftSnapshot(input)
      afterSave.run()
    },
  }
})

const layer = (
  id: string,
  type: GlyphLayerData['type'],
  associatedMasterId = id
): GlyphLayerData => ({
  id,
  name: id,
  type,
  associatedMasterId,
  paths: [],
  componentRefs: [],
  componentIds: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 500, lsb: 0, rsb: 0 },
})

const makeGlyph = (id: string, ids = ['Light', 'Bold']): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  layerOrder: [...ids, 'copy'],
  activeLayerId: ids[0],
  layers: {
    ...Object.fromEntries(ids.map((name) => [name, layer(name, 'master')])),
    copy: layer('copy', 'backup', ids.at(-1)),
  },
})

const withBrace = (glyph: GlyphData): GlyphData => ({
  ...glyph,
  layerOrder: [...glyph.layerOrder!, 'mid'],
  layers: {
    ...glyph.layers,
    mid: { ...layer('mid', 'brace', 'Bold'), braceLocation: { Weight: 50 } },
  },
})

const open = async (projectId: string) => {
  const fontData: FontData = {
    glyphs: {
      A: makeGlyph('A'),
      B: makeGlyph('B'),
      C: makeGlyph('C', ['Light']),
      D: makeGlyph('D', ['Bold']),
      E: withBrace(makeGlyph('E')),
      F: withBrace(makeGlyph('F', ['Bold'])),
    },
    glyphOrder: ['A', 'B', 'C', 'D', 'E', 'F'],
    unitsPerEm: 1000,
    axes: { axes: [], mappings: [] },
    sources: {
      Light: { id: 'Light', name: 'Light', location: {} },
      Bold: { id: 'Bold', name: 'Bold', location: {} },
    },
  }
  await saveProjectDraft({
    id: projectId,
    title: 'T',
    lastModified: 2,
    createdAt: 1,
    updatedAt: 2,
    sourceName: 'T',
    sourceType: 'local',
    githubSource: null,
    fontData,
    projectMetadata: null,
    projectSourceData: null,
    projectSourceFormat: 'designspace',
    projectRoundTripFormat: null,
    projectGlyphsPackage: null,
  })
  const draft = await loadProjectDraftMetadata(projectId)
  useStore.getState().loadProjectState(projectId, 'T', draft!.fontData)
}

const renderDialog = (onClose: () => void) =>
  renderWithProviders(
    <FontSettingsModal
      fontData={useStore.getState().fontData}
      isOpen
      projectTitle="T"
      onClose={onClose}
      onSave={saveFontSettings}
    />
  )

const clickButton = async (name: string) =>
  userEvent.click((await screen.findAllByRole('button', { name })).at(-1)!)

afterEach(() => {
  afterSave.run = () => {}
  useStore.getState().closeProjectState()
})

it('removes a master from glyphs that are not loaded too', async () => {
  await open('remove')
  useStore.getState().setActiveMasterId('Bold')
  const onClose = vi.fn()
  renderDialog(onClose)
  await userEvent.click(screen.getAllByRole('tab')[1])
  await clickButton('移除')
  expect(await screen.findByRole('alertdialog')).toHaveTextContent('Bold')
  await clickButton('移除')
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(screen.getByRole('button', { name: '移除' })).toBeDisabled()
  await clickButton('套用')

  await waitFor(() =>
    expect(Object.keys(useStore.getState().fontData!.sources!)).toEqual([
      'Light',
    ])
  )
  expect(useStore.getState().activeMasterId).toBe('Light')
  expect([...useStore.getState().dirtyGlyphIds].sort()).toEqual([
    'A',
    'B',
    'D',
    'E',
    'F',
  ])
  await flushCurrentDraft()
  for (const [id, layers] of [
    ['A', ['Light']],
    ['B', ['Light']],
    ['C', ['Light', 'copy']],
    ['D', ['Light']],
    ['E', ['Light', 'mid']],
    ['F', ['Light', 'mid']],
  ] as const) {
    const glyph = (await loadProjectGlyphGeometry('remove', id))!
    expect(Object.keys(glyph.layers!).sort()).toEqual([...layers].sort())
    expect(glyph.layers!.Light.type).toBe('master')
    expect(glyph.layerOrder).toEqual(layers)
    expect(
      Object.values(glyph.layers!).map((item) => item.associatedMasterId)
    ).toEqual(layers.map(() => 'Light'))
  }
})

it('stays open until the settings are saved', async () => {
  await open('slow')
  const onClose = vi.fn()
  let finish: (isSaved: boolean) => void = () => {}
  renderWithProviders(
    <FontSettingsModal
      fontData={useStore.getState().fontData}
      isOpen
      onClose={onClose}
      onSave={() => new Promise<boolean>((resolve) => (finish = resolve))}
    />
  )
  const [family] = screen.getAllByRole('textbox')
  await userEvent.type(family, 'New')
  await clickButton('套用')
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  finish(false)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '套用' })).toBeEnabled()
  )
  expect(onClose).not.toHaveBeenCalled()
  expect(family).toHaveValue('New')

  await clickButton('套用')
  finish(true)
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
})

it('asks before it drops settings that were not applied', async () => {
  await open('ask')
  const onClose = vi.fn()
  renderDialog(onClose)
  const [family] = screen.getAllByRole('textbox')
  await userEvent.type(family, 'New')
  await userEvent.keyboard('{Escape}')
  expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  expect(onClose).not.toHaveBeenCalled()
  await clickButton('繼續編輯')
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(family).toHaveValue('New')

  await userEvent.keyboard('{Escape}')
  await clickButton('放棄修改')
  expect(onClose).toHaveBeenCalledOnce()
})

it('closes at once when nothing was changed', async () => {
  await open('same')
  const onClose = vi.fn()
  renderDialog(onClose)
  await clickButton('關閉')
  expect(onClose).toHaveBeenCalledOnce()
})

it('saves edits made while the project closes', async () => {
  await open('closing')
  const store = useStore.getState()
  const setFamily = (familyName: string) =>
    store.updateFontInfo({ fontInfo: { familyName } as FontData['fontInfo'] })
  setFamily('First')
  afterSave.run = () => {
    afterSave.run = () => {}
    setFamily('Second')
  }
  const { result } = renderHook(() => useCloseProjectWithDraftSave())
  await result.current.closeProject()
  expect(useStore.getState().projectId).toBeNull()
  const { fontData } = (await loadProjectDraftMetadata('closing'))!
  expect(fontData.fontInfo!.familyName).toBe('Second')
})
