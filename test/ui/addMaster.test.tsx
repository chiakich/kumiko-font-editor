// @vitest-environment happy-dom
import 'fake-indexeddb/auto'

import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { FontAxis, GlyphData } from '@/domain'
import { FontSettingsModal } from '@/features/common/projectControl/FontSettingsModal'
import { getNextAxis } from '@/features/common/projectControl/fontSettings/utils/model'
import { saveFontSettings } from '@/features/common/projectControl/fontSettings/utils/saveFontSettings'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometry,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

vi.setConfig({ testTimeout: 30_000 })

vi.mock('@/lib/project/draftSaveWorkerClient', async () => {
  const { saveDraftSnapshot } = await import('@/lib/project/draftSave')
  return { saveDraftSnapshotInWorker: saveDraftSnapshot }
})

const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  layerOrder: ['Regular'],
  activeLayerId: 'Regular',
  layers: {
    Regular: {
      id: 'Regular',
      name: 'Regular',
      type: 'master',
      associatedMasterId: 'Regular',
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 500, lsb: 0, rsb: 500 },
    },
  },
})

const open = async (id: string) => {
  await saveProjectDraft({
    id,
    title: 'T',
    lastModified: 2,
    createdAt: 1,
    updatedAt: 2,
    sourceName: 'T',
    sourceType: 'local',
    githubSource: null,
    fontData: {
      glyphs: { A: makeGlyph('A') },
      glyphOrder: ['A'],
      unitsPerEm: 1000,
      sources: { Regular: { id: 'Regular', name: 'Regular', location: {} } },
    },
    projectMetadata: null,
    projectSourceData: null,
    projectSourceFormat: null,
    projectRoundTripFormat: null,
    projectGlyphsPackage: null,
  })
  const draft = await loadProjectDraftMetadata(id)
  useStore.getState().loadProjectState(id, 'T', draft!.fontData)
  const onClose = vi.fn()
  renderWithProviders(
    <FontSettingsModal
      fontData={useStore.getState().fontData}
      isOpen
      projectTitle="T"
      onClose={onClose}
      onSave={saveFontSettings}
    />
  )
  return onClose
}

const topDialog = () => within(screen.getAllByRole('dialog').at(-1)!)

const openAddMaster = async () => {
  await userEvent.click(screen.getAllByRole('tab')[1])
  await userEvent.click(screen.getByRole('button', { name: '加入 master' }))
  fireEvent.change(topDialog().getByRole('combobox'), {
    target: { value: 'copy' },
  })
}

// The field puts its text back a frame late, over what was typed since.
const typeKeys = async (input: HTMLElement, keys: string[]) => {
  for (const key of keys) {
    await userEvent.type(input, key)
    for (let frame = 0; frame < 2; frame += 1) {
      await new Promise(requestAnimationFrame)
    }
  }
}

afterEach(() => useStore.getState().closeProjectState())

it('saves a new master together with the axis that was just added', async () => {
  const onClose = await open('add')
  // Not saved yet when the master is added.
  useStore.getState().addGlyphs([{ id: 'B', name: 'B', unicode: '0042' }])
  await userEvent.click(screen.getByRole('button', { name: '新增' }))
  await openAddMaster()
  expect(topDialog().getByText(/已經有「Regular」/)).toBeTruthy()

  const weight = topDialog().getByRole('spinbutton')
  await userEvent.clear(weight)
  await userEvent.type(weight, '700')
  expect(topDialog().queryByText(/已經有「Regular」/)).toBeNull()
  await userEvent.click(
    topDialog().getByRole('button', { name: '建立 master' })
  )
  await waitFor(() => expect(onClose).toHaveBeenCalled())

  const { fontData } = (await loadProjectDraftMetadata('add'))!
  expect(fontData.axes!.axes.map(({ tag }) => tag)).toEqual(['wght'])
  const [, added] = Object.values(fontData.sources!)
  expect(added.location).toEqual({ weight: 700 })
  for (const id of ['A', 'B']) {
    const { layers } = (await loadProjectGlyphGeometry('add', id))!
    expect(layers).toHaveProperty(added.id)
  }
})

it('stays open while a master is made', async () => {
  const onClose = await open('busy')
  await openAddMaster()
  const create = topDialog().getByRole('button', { name: '建立 master' })
  fireEvent.click(create)
  fireEvent.keyDown(create, { key: 'Escape' })
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(screen.getByRole('dialog', { name: '加入 master' })).toBeTruthy()
})

it('takes the default of the axis for an empty position', async () => {
  await open('empty')
  await userEvent.click(screen.getByRole('button', { name: '新增' }))
  await openAddMaster()
  const weight = topDialog().getByRole<HTMLInputElement>('spinbutton')
  await typeKeys(weight, ['{Backspace}', '{Backspace}'])
  expect(weight.value).toBe('4')
  await typeKeys(weight, ['{Backspace}'])
  expect(weight.value).toBe('')
  expect(topDialog().getByText(/已經有「Regular」/)).toBeTruthy()
  await typeKeys(weight, ['6', '5', '{Home}'])
  expect(weight.value).toBe('65')
})

it('says that a font without axes gets no variable font', async () => {
  await open('no-axis')
  await openAddMaster()
  expect(topDialog().getByText(/還沒有變化軸/)).toBeTruthy()
})

it('moves a master with a number for each axis', async () => {
  const onClose = await open('move')
  await userEvent.click(screen.getByRole('button', { name: '新增' }))
  await userEvent.click(screen.getAllByRole('tab')[1])
  const weight = screen
    .getAllByRole<HTMLInputElement>('spinbutton')
    .find(({ value }) => value === '400')!
  await userEvent.clear(weight)
  await userEvent.type(weight, '300')
  await userEvent.click(screen.getByRole('button', { name: '套用' }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  const { sources } = useStore.getState().fontData!
  expect(sources!.Regular.location).toEqual({ weight: 300 })
})

it('offers an axis that the font does not have yet', () => {
  const axes: FontAxis[] = []
  for (let index = 0; index < 7; index += 1) axes.push(getNextAxis(axes))
  expect(axes.map(({ tag }) => tag)).toEqual([
    'wght',
    'wdth',
    'slnt',
    'opsz',
    'ital',
    'AX01',
    'AX02',
  ])
  axes[5].tag = 'GRAD'
  expect(getNextAxis(axes)).toMatchObject({ name: 'axis 3', tag: 'AX03' })
})
