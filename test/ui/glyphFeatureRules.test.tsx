// @vitest-environment happy-dom
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData, GlyphData } from '@/domain'
import { generateFea } from '@/lib/openTypeFeatures/generateFea'
import { BehaviorsPanel } from '@/features/editor/rightPanel/behaviors/BehaviorsPanel'
import { useStore } from '@/store'
import { importFea } from '../openTypeFeatures/openTypeFeatureTestHelpers'
import { renderWithProviders } from './renderWithProviders'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
const { loadGeometry } = vi.hoisted(() => ({ loadGeometry: vi.fn() }))
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: loadGeometry,
}))

const glyph = (id: string, unicode?: string): GlyphData => ({
  id,
  name: id,
  unicodes: unicode ? [unicode] : [],
  activeLayerId: 'regular',
  layerOrder: ['regular'],
  layers: {
    regular: {
      id: 'regular',
      name: 'Regular',
      type: 'master',
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { lsb: 0, rsb: 0, width: 500 },
    },
  },
})

function Panel() {
  const fontData = useStore((state) => state.fontData)!
  return <BehaviorsPanel fontData={fontData} glyph={fontData.glyphs.f} />
}

const show = (glyphs: GlyphData[], fea = '') => {
  const fontData: FontData = {
    glyphs: Object.fromEntries(glyphs.map((item) => [item.id, item])),
    glyphOrder: glyphs.map(({ id }) => id),
    unitsPerEm: 1000,
    openTypeFeatures: importFea(fea),
  }
  useStore.setState({ fontData, projectId: null })
  renderWithProviders(<Panel />)
}
const current = () => useStore.getState().fontData!

beforeEach(() => {
  useStore.setState({ fontData: null })
})

it('makes a ligature from the glyph and draws a start for it', async () => {
  const user = userEvent.setup()
  show([glyph('f', '0066'), glyph('i', '0069')])
  await user.click(screen.getByRole('button', { name: '＋ 加進特性' }))
  await user.click(await screen.findByRole('menuitem', { name: /liga/ }))
  await user.click(
    (await screen.findAllByRole('button', { name: /選字形$/ }))[0]
  )
  const dialog = await screen.findByRole('dialog')
  await user.clear(within(dialog).getByPlaceholderText(/搜尋名稱/))
  await user.type(within(dialog).getByPlaceholderText(/搜尋名稱/), 'i')
  await user.click(within(dialog).getAllByText('i').at(-1)!)
  await user.click(await screen.findByRole('button', { name: '拼出 f_i' }))
  await vi.waitFor(() =>
    expect(generateFea(current().openTypeFeatures!).text).toContain(
      'sub f i by f_i;'
    )
  )
  expect(current().glyphs.f_i.layers?.regular.metrics.width).toBe(1000)
  expect(current().glyphOrder).toContain('f_i')
})

it('offers to delete a glyph nothing uses after its rule is gone', async () => {
  const user = userEvent.setup()
  show(
    [glyph('f', '0066'), glyph('f.alt'), glyph('i', '0069')],
    'feature salt { sub f by f.alt; } salt;'
  )
  await user.click(screen.getByRole('button', { name: '刪除規則' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('f.alt')
  await user.click(within(dialog).getByRole('button', { name: '保留' }))
  expect(current().glyphs['f.alt']).toBeDefined()
  expect(generateFea(current().openTypeFeatures!).text).not.toContain('sub f')
})

it('keeps edits made while the parts of a ligature load', async () => {
  const user = userEvent.setup()
  let finish: (glyphs: GlyphData[]) => void = () => {}
  loadGeometry.mockReturnValue(
    new Promise<GlyphData[]>((resolve) => {
      finish = resolve
    })
  )
  const part = glyph('i', '0069')
  show(
    [glyph('f', '0066'), { ...part, layers: undefined }],
    'feature liga { sub f i by f_i; } liga; feature kern { pos f i -10; } kern;'
  )
  useStore.setState({ projectId: 'project' })
  await user.click(screen.getByRole('button', { name: '拼出 f_i' }))
  expect(loadGeometry).toHaveBeenCalled()
  const value = screen.getByDisplayValue('-10')
  await user.clear(value)
  await user.type(value, '-77{Enter}')
  finish([part])
  await vi.waitFor(() => expect(current().glyphs.f_i).toBeDefined())
  expect(generateFea(current().openTypeFeatures!).text).toContain('pos f i -77')
})
