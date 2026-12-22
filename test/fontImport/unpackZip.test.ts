import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { unpackZip } from '@/lib/fontFormats/unpackZip'

const makeZip = (name: string, paths: string[]) =>
  new File(
    [
      zipSync(
        Object.fromEntries(paths.map((path) => [path, strToU8(path)]))
      ) as Uint8Array<ArrayBuffer>,
    ],
    name
  )

const list = async (name: string, paths: string[]) =>
  (await unpackZip([makeZip(name, paths)])).map(
    (file) => file.webkitRelativePath || `file:${file.name}`
  )

it('gives the files of a folder in a ZIP the paths of a chosen folder', async () => {
  expect(
    await list('A.ufo.zip', ['A.ufo/metainfo.plist', 'A.ufo/glyphs/a.glif'])
  ).toEqual(['A.ufo/metainfo.plist', 'A.ufo/glyphs/a.glif'])
  expect(
    await list('Family.zip', ['Family.designspace', 'm/A.ufo/metainfo.plist'])
  ).toEqual(['Family/Family.designspace', 'Family/m/A.ufo/metainfo.plist'])
  expect(await list('A.zip', ['metainfo.plist', 'glyphs/a.glif'])).toEqual([
    'A.ufo/metainfo.plist',
    'A.ufo/glyphs/a.glif',
  ])
})

it('takes the only font out of a ZIP', async () => {
  const paths = ['Font/OFL.txt', 'Font/A.ttf', '__MACOSX/Font/._A.ttf']
  expect(await list('Font.zip', paths)).toEqual(['file:A.ttf'])
  const [file] = await unpackZip([makeZip('Font.zip', paths)])
  expect(await file.text()).toBe('Font/A.ttf')
})

it('says what is wrong with a ZIP', async () => {
  await expect(list('A.zip', ['A.ttf', 'B.otf'])).rejects.toThrow(
    '2 個字型（A.ttf、B.otf）'
  )
  await expect(list('A.zip', ['a.txt'])).rejects.toThrow('沒有可以匯入的字型')
  await expect(unpackZip([new File(['not a zip'], 'A.zip')])).rejects.toThrow(
    '無法讀取這個 ZIP 檔'
  )
})

it('leaves other files alone', async () => {
  const files = [new File(['a'], 'A.ttf')]
  expect(await unpackZip(files)).toBe(files)
})
