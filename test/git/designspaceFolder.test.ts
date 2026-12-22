import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  designspaceToFontAxes,
  parseDesignspace,
} from '@/lib/fontFormats/designspace'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, designspace, glif, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const widthOf = (text: string) => /advance width="(\d+)"/.exec(text)?.[1]

const FOLDERS = [
  { name: 'at the root', ufos: '', path: 'Font.designspace', toUfos: '' },
  {
    name: 'beside the UFOs in a folder',
    ufos: 'sources/',
    path: 'sources/Font.designspace',
    toUfos: '',
  },
  {
    name: 'above the UFOs',
    ufos: 'sources/masters/',
    path: 'sources/Font.designspace',
    toUfos: './masters/',
  },
  {
    name: 'in a folder of its own',
    ufos: 'masters/',
    path: 'sources/Font.designspace',
    toUfos: '../masters/',
  },
]

describe.each(FOLDERS)(
  'a designspace $name',
  ({ name, ufos, path, toUfos }) => {
    const relocate = (files: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(files).map(([file, text]) =>
          file === 'Font.designspace'
            ? [path, text.replaceAll('filename="', `filename="${toUfos}`)]
            : [`${ufos}${file}`, text]
        )
      )
    const files = relocate({
      ...BASE,
      'Font.designspace': designspace(700).replace(
        '</sources>',
        '<source filename="Bold.ufo" name="Middle" layer="middle"><location><dimension name="Weight" xvalue="400"/></location></source></sources>'
      ),
    })

    it('sends each master to its own file', async () => {
      const project = await setup(`send ${name}`, {}, files)
      await project.setWidth('A', 'Bold', 777)
      const sent = await project.filesAt(await project.send())
      expect(widthOf(sent[`${ufos}Light.ufo/glyphs/A.glif`])).toBe('500')
      expect(widthOf(sent[`${ufos}Bold.ufo/glyphs/A.glif`])).toBe('777')
      expect(sent[path]).toBe(files[path])
    })

    it('changes only what was edited in the designspace', async () => {
      const id = `settings ${name}`
      const project = await setup(id, {}, files)
      const record = (await loadKumikoProjectRecord(id))!
      const before = parseDesignspace(files[path])
      await saveKumikoProjectRecord({
        ...record,
        syncDirty: 1,
        axes: designspaceToFontAxes({
          ...before,
          axes: [{ ...before.axes[0], maximum: 900 }],
        }),
        sources: {
          ...record.sources,
          Bold: { ...record.sources!.Bold, location: { Weight: 900 } },
        },
      })
      const sent = await project.filesAt(await project.send())
      const after = parseDesignspace(sent[path])
      expect(after.axes[0].maximum).toBe(900)
      expect(
        after.sources.map(({ filename, name, layer, location }) => [
          filename,
          name,
          layer,
          location.Weight,
        ])
      ).toEqual([
        [`${toUfos}Light.ufo`, 'Light', undefined, 100],
        [`${toUfos}Bold.ufo`, 'Bold', undefined, 900],
        [`${toUfos}Bold.ufo`, 'Middle', 'middle', 400],
      ])
    })

    it('takes updates into the master they belong to', async () => {
      const project = await setup(`pull ${name}`, {}, files)
      heads.set(
        'owner/repo:main',
        await project.commit(
          { [`${ufos}Bold.ufo/glyphs/A.glif`]: glif('A', 888) },
          project.base
        )
      )
      await project.pull()
      const { layers } = (await project.glyphs()).get('A')!
      expect(layers.Light.metrics.width).toBe(500)
      expect(layers.Bold.metrics.width).toBe(888)
      expect(layers['public.default']).toBeUndefined()
    })
  }
)
