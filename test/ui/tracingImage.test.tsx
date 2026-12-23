// @vitest-environment happy-dom
import 'fake-indexeddb/auto'

import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { TracingImageRow } from '@/features/editor/rightPanel/components/LayerListCard/TracingImageRow'
import {
  openTracingGlyph,
  startAdjusting,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'
import { pasteTracingImage } from '@/features/editor/tracingImage/incomingPictures'
import { deleteKumikoProject } from '@/lib/project/projectRepository'
import { loadTracingImage } from '@/lib/tracingImage/tracingImagePersistence'
import { readSheet, writeInk } from '@/lib/tracingImage/pictureFiles'
import { useStore } from '@/store'
import {
  drawPicture,
  drawSan,
  drawWang,
  type Rect,
} from '../tracingImage/drawing'
import { renderWithProviders } from './renderWithProviders'

vi.mock('@/lib/tracingImage/pictureFiles', () => ({
  readSheet: vi.fn(),
  readInk: vi.fn(async () => ({})),
  writeInk: vi.fn(async () => new Blob(['ink'])),
  writeSheet: vi.fn(async () => new Blob(['sheet'])),
}))

const nothing = () => {}
vi.stubGlobal(
  'Path2D',
  class {
    constructor() {
      return new Proxy(this, { get: () => nothing })
    }
  }
)
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === 'measureText'
          ? () => ({ width: 1 })
          : nothing,
  }) as never
)

const makeGlyph = (id: string) => ({
  id,
  name: id,
  unicodes: [],
  activeLayerId: 'L',
  layers: {
    L: {
      id: 'L',
      name: 'L',
      type: 'master',
      associatedMasterId: 'L',
      paths: [
        {
          id: 'p',
          closed: false,
          nodes: [0, 100].map((x) => ({
            id: `n${x}`,
            x,
            y: 0,
            kind: 'oncurve',
            segmentType: 'line',
          })),
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
})

const clipboard = { readText: vi.fn(async () => ''), read: vi.fn() }

beforeEach(async () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: clipboard,
    configurable: true,
  })
  HTMLElement.prototype.setPointerCapture = nothing
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
  } as never)
  useStore.setState({
    selectedGlyphId: 'A',
    editorGlyphIds: ['A'],
    editorActiveGlyphIndex: 0,
  })
  useStore.temporal.getState().clear()
  renderWithProviders(
    <>
      <CanvasWorkspace />
      <TracingImageRow />
    </>
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
})

afterEach(async () => {
  cleanup()
  await openTracingGlyph(null, null)
  await deleteKumikoProject('p')
  useStore.getState().closeProjectState()
  vi.clearAllMocks()
})

const showPicture = (ink: Rect[], width = 300) =>
  vi.mocked(readSheet).mockResolvedValue({
    canvas: document.createElement('canvas'),
    pixels: drawPicture(width, 300, ink),
    readDetail: () => null,
  })
const choose = (name = 'sheet.jpg', type = 'image/jpeg') =>
  fireEvent.change(document.querySelector('input[accept="image/*"]')!, {
    target: { files: [new File(['x'], name, { type })] },
  })
const press = (key: string, init = {}) =>
  fireEvent.keyDown(document.body, { key, ...init })
const boxOf = () => useTracingImageStore.getState().record?.box
const nodesOf = () =>
  useStore
    .getState()
    .fontData!.glyphs.A!.layers!.L!.paths.flatMap(({ nodes }) => nodes)

const addPicture = async () => {
  showPicture(drawWang(100, 100))
  choose()
  await userEvent.click(await screen.findByText('描這個字'))
  await waitFor(() => expect(boxOf()).toBeDefined())
}

it('takes a picture of one character with one click', async () => {
  showPicture(drawWang(100, 100))
  choose()
  expect(await screen.findByText(/已經框好/)).toBeInTheDocument()
  expect(screen.getByText(/只存在這個瀏覽器/)).toBeInTheDocument()
  await userEvent.click(screen.getByText('描這個字'))
  await waitFor(() => expect(boxOf()).toBeDefined())
  // No other glyph tells the margins, so 8% of the body stays free.
  expect(boxOf()).toEqual({ x: 80, y: -40, width: 840, height: 840 })
  expect(screen.queryByRole('dialog')).toBeNull()
  // One character is not a sheet to come back to.
  expect(useTracingImageStore.getState().sheet).toBeNull()
})

it('picks from a sheet by a tap or by keys, and remembers it', async () => {
  showPicture([...drawWang(40, 100), ...drawSan(240, 100)], 380)
  choose()
  const picture = await screen.findByRole('group', { name: '圖片' })
  expect(document.querySelectorAll('[data-character]')).toHaveLength(2)
  expect(screen.getByText('描這個字')).toBeDisabled()

  picture.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 190, height: 150 }) as DOMRect
  const at = { clientX: 145, clientY: 75, isPrimary: true, button: 0 }
  fireEvent.pointerDown(picture, at)
  fireEvent.pointerUp(picture, at)
  const frame = () => document.querySelector('[data-frame]')?.getAttribute('d')
  expect(frame()).toBe('M240 100h100v100h-100z')
  fireEvent.keyDown(picture, { key: 'ArrowLeft' })
  expect(frame()).toBe('M40 100h100v100h-100z')

  fireEvent.keyDown(picture, { key: 'Enter' })
  await waitFor(() => expect(boxOf()).toBeDefined())
  expect(vi.mocked(writeInk).mock.calls[0][0].width).toBe(100)

  act(() => useStore.setState({ editorGlyphIds: ['B'] }))
  await userEvent.click(await screen.findByLabelText('從同一張稿紙選字'))
  await waitFor(() => expect(frame()).toBe('M240 100h100v100h-100z'))
})

it('frames what a finger drags round', async () => {
  showPicture([...drawWang(40, 100), ...drawSan(240, 100)], 380)
  choose()
  const picture = await screen.findByRole('group', { name: '圖片' })
  picture.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 380, height: 300 }) as DOMRect
  const at = (clientX: number, clientY: number) => ({
    clientX,
    clientY,
    isPrimary: true,
    button: 0,
    pointerType: 'touch',
  })
  fireEvent.pointerDown(picture, at(20, 80))
  fireEvent.pointerMove(picture, at(100, 150))
  fireEvent.pointerUp(picture, at(170, 230))
  expect(document.querySelector('[data-frame]')?.getAttribute('d')).toBe(
    'M40 100h100v100h-100z'
  )
  fireEvent.pointerDown(picture, at(0, 0))
  fireEvent.pointerUp(picture, at(60, 60))
  expect(screen.getByText(/沒有筆畫/)).toBeInTheDocument()
  expect(screen.getByText('描這個字')).toBeDisabled()
})

it('says when a file is no picture', async () => {
  vi.spyOn(console, 'warn').mockImplementationOnce(nothing)
  vi.mocked(readSheet).mockRejectedValue(new Error('unreadable'))
  choose('font.ttf', 'font/ttf')
  expect(await screen.findByRole('alert')).toHaveTextContent('不是能讀取的圖片')
  expect(screen.getByText('描這個字')).toBeDisabled()
})

it('lets no key change the glyph while the picture is adjusted', async () => {
  act(() => {
    useStore.getState().updateGlyphMetrics('A', { width: 900 })
    useStore.getState().setSelectedNodeIds(['p:n100'])
  })
  await addPicture()
  const before = boxOf()!
  act(startAdjusting)
  for (const key of ['a', 'x', 'v', 'z']) press(key, { metaKey: true })
  press('Delete')
  press('ArrowRight')
  press('ArrowUp', { shiftKey: true })
  expect(boxOf()).toEqual({ ...before, x: before.x + 1, y: before.y + 10 })
  expect(nodesOf().map(({ x, y }) => [x, y])).toEqual([
    [0, 0],
    [100, 0],
  ])
  expect(useStore.getState().fontData!.glyphs.A!.layers!.L!.metrics.width).toBe(
    900
  )
  expect(clipboard.readText).not.toHaveBeenCalled()

  press('Escape')
  expect(boxOf()).toEqual(before)
  expect(screen.queryByText(/拉角落縮放/)).toBeNull()
})

it('ends adjusting with Enter, a tool or another glyph, and keeps the place', async () => {
  await addPicture()
  const isAdjusting = () =>
    useTracingImageStore.getState().adjustedFrom !== null
  for (const end of [
    () => press('Enter'),
    () => press('p'),
    () => fireEvent.click(screen.getByText('完成')),
  ]) {
    const { x } = boxOf()!
    act(startAdjusting)
    expect(screen.getByText(/拉角落縮放/)).toBeInTheDocument()
    press('ArrowRight')
    end()
    expect(isAdjusting()).toBe(false)
    expect(boxOf()!.x).toBe(x + 1)
  }
  act(startAdjusting)
  press(' ')
  expect(isAdjusting()).toBe(true)
  press('Enter')
  fireEvent.keyUp(document.body, { key: ' ' })
  // The pen, which was in use before, comes back.
  act(() => useStore.getState().setSelectedNodeIds(['p:n100']))
  press('Backspace')
  expect(nodesOf()).toHaveLength(1)
  act(startAdjusting)
  act(() => useStore.setState({ editorGlyphIds: ['B'] }))
  expect(isAdjusting()).toBe(false)
})

const wait = (time: number) =>
  act(() => new Promise((resolve) => setTimeout(resolve, time)))

const pasteWith = async (text: string, fileName?: string) => {
  press('v', { metaKey: true })
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.assign(event, {
    clipboardData: {
      getData: () => text,
      files: fileName ? [new File(['x'], fileName, { type: 'image/png' })] : [],
    },
  })
  document.body.dispatchEvent(event)
  await wait(20)
}
const OUTLINE =
  '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 0L9 9Z"/></svg>'
const isPicking = () => useTracingImageStore.getState().picking !== null

it('pastes outlines before pictures, and pictures only without other text', async () => {
  showPicture(drawWang(100, 100))
  await pasteWith(OUTLINE, 'image.png')
  expect(nodesOf().length).toBeGreaterThan(2)
  expect(isPicking()).toBe(false)

  const count = nodesOf().length
  await pasteWith('字', 'image.png')
  expect(isPicking()).toBe(false)
  await pasteWith('', 'image.png')
  expect(await screen.findByText('描這個字')).toBeInTheDocument()
  expect(nodesOf()).toHaveLength(count)
  // The event holds it all, so no browser has to ask.
  expect(clipboard.readText).not.toHaveBeenCalled()
  expect(clipboard.read).not.toHaveBeenCalled()
})

it('pastes a copied file, which comes with its name as text', async () => {
  showPicture(drawWang(100, 100))
  await pasteWith('scan 1.png', 'scan 1.png')
  expect(await screen.findByText('描這個字')).toBeInTheDocument()
})

it('still pastes outlines in a browser that sends no paste event', async () => {
  clipboard.readText.mockResolvedValue(OUTLINE)
  press('v', { metaKey: true })
  await wait(300)
  expect(nodesOf().length).toBeGreaterThan(2)
})

it('says how to paste when the browser refuses it to the menu', async () => {
  const create = vi.spyOn(toaster, 'create').mockReturnValue('toast')
  vi.spyOn(console, 'warn').mockImplementationOnce(nothing)
  clipboard.readText.mockResolvedValue('')
  clipboard.read.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
  await pasteTracingImage('', null)
  expect(create.mock.calls[0][0].title).toMatch(/Cmd\/Ctrl\+V/)
  create.mockRestore()
})

// Holds back the picture that is being written until the test lets go.
const holdWriting = () => {
  let release = nothing
  vi.mocked(writeInk).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(new Blob(['late']))
      })
  )
  return () => release()
}

it.each([
  ['closed', nothing],
  [
    'left for another glyph',
    () => act(() => useStore.setState({ editorGlyphIds: ['B'] })),
  ],
])(
  'puts no picture anywhere when it is %s while saving',
  async (reason, leave) => {
    showPicture([...drawWang(40, 100), ...drawSan(240, 100)], 380)
    choose()
    const picture = await screen.findByRole('group', { name: '圖片' })
    fireEvent.keyDown(picture, { key: 'ArrowRight' })
    const release = holdWriting()
    fireEvent.keyDown(picture, { key: 'Enter' })
    await wait(0)
    if (reason === 'closed') await userEvent.keyboard('{Escape}')
    else leave()
    await wait(10)
    release()
    await wait(20)
    const { record, sheet, picking } = useTracingImageStore.getState()
    expect([record, sheet, picking]).toEqual([null, null, null])
    expect(await loadTracingImage('p', 'A')).toBeNull()
    expect(await loadTracingImage('p', 'B')).toBeNull()
  }
)

it('keeps a second picture open that came while the first was saved', async () => {
  showPicture(drawWang(100, 100))
  choose()
  await screen.findByText(/已經框好/)
  const release = holdWriting()
  fireEvent.click(screen.getByText('描這個字'))
  await wait(0)
  await userEvent.keyboard('{Escape}')
  choose('second.png')
  await wait(20)
  release()
  await wait(20)
  expect(isPicking()).toBe(true)
  expect(boxOf()).toBeUndefined()
})

it('takes a file that is dropped anywhere in the editor', async () => {
  showPicture(drawWang(100, 100))
  const drag = (type: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, {
      dataTransfer: {
        types: ['Files'],
        files: [new File(['x'], 'a.png', { type: 'image/png' })],
      },
    })
    act(() => void document.body.dispatchEvent(event))
    return event.defaultPrevented
  }
  expect(drag('dragover')).toBe(true)
  expect(screen.getByText('放開就能描這張圖')).toBeInTheDocument()
  expect(drag('drop')).toBe(true)
  expect(await screen.findByText('描這個字')).toBeInTheDocument()
  expect(screen.queryByText('放開就能描這張圖')).toBeNull()
})

it('takes a dropped file while the settings are open, but not over a dialog', async () => {
  await addPicture()
  await userEvent.click(screen.getByLabelText('設定描圖底稿'))
  await screen.findByText('重新選圖')
  const drop = () => {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(event, {
      dataTransfer: {
        types: ['Files'],
        files: [new File(['x'], 'a.png', { type: 'image/png' })],
      },
    })
    act(() => void document.body.dispatchEvent(event))
  }
  const other = document.createElement('div')
  Object.assign(other.dataset, { scope: 'dialog', state: 'open' })
  other.setAttribute('role', 'dialog')
  document.body.append(other)
  drop()
  expect(isPicking()).toBe(false)
  other.remove()
  drop()
  expect(isPicking()).toBe(true)
})
