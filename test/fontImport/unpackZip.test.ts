import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { importUfoWorkspace } from '@/lib/fontFormats/adapters/ufo'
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

it('does not take the folder it adds for a UFO', async () => {
  const paths = ['Fam.designspace', 'Light.ufo/metainfo.plist']
  expect(await list('Fam.ufo.zip', paths)).toEqual([
    'Fam/Fam.designspace',
    'Fam/Light.ufo/metainfo.plist',
  ])
  expect(
    await list('F.glyphspackage.zip', ['fontinfo.plist', 'glyphs/A_.glyph'])
  ).toEqual([
    'F.glyphspackage/fontinfo.plist',
    'F.glyphspackage/glyphs/A_.glyph',
  ])
})

it('keeps glyphs whose names start with a dot', async () => {
  const paths = [
    'A.ufo/glyphs/.notdef.glif',
    'A.ufo/glyphs/._.notdef.glif',
    'A.ufo/.git/x.plist',
    '__MACOSX/A.ufo/glyphs/._a.glif',
  ]
  expect(await list('A.zip', paths)).toEqual(['A.ufo/glyphs/.notdef.glif'])
})

// Changes the directory of a ZIP in the way that other tools write it.
const editDirectory = async (
  zip: File,
  edit: (view: DataView, bytes: Uint8Array, entry: number, end: number) => void
) => {
  const bytes = new Uint8Array(await zip.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const end = bytes.length - 22
  edit(view, bytes, view.getUint32(end + 16, true), end)
  return new File([bytes], zip.name)
}

it.each([
  ['macOS', [0xe6, 0x98, 0x8e], '明'],
  ['an older Windows tool', [0xa9, 0xfa, 0x61], '明a'],
])('reads names that %s wrote', async (_, name, expected) => {
  const zip = await editDirectory(
    makeZip('A.zip', ['xxx.ttf']),
    (__, bytes, entry) => bytes.set(name, entry + 46)
  )
  const [file] = await unpackZip([zip])
  expect(file.name).toBe(`${expected}.ttf`)
})

it('reads every file when the ZIP states fewer', async () => {
  const zip = await editDirectory(
    makeZip('A.zip', ['A.ufo/a.plist', 'A.ufo/b.plist']),
    (view, _, __, end) => {
      view.setUint16(end + 8, 1, true)
      view.setUint16(end + 10, 1, true)
    }
  )
  expect(await unpackZip([zip])).toHaveLength(2)
})

it('reads a ZIP with bytes after its end', async () => {
  const zip = makeZip('A.zip', ['A.ttf'])
  const padded = new File([zip, new Uint8Array(500)], 'A.zip')
  expect(await unpackZip([padded])).toHaveLength(1)
})

it('says that a ZIP has a password', async () => {
  const zip = await editDirectory(
    makeZip('A.zip', ['A.ttf']),
    (view, _, entry) => view.setUint16(entry + 8, 1, true)
  )
  await expect(unpackZip([zip])).rejects.toThrow('有密碼')
})

const makeFamily = (source: string) => {
  const text = (body: string) => strToU8(`<?xml version="1.0"?>${body}`)
  const makeUfo = (name: string, contents: string) => ({
    [`${name}/metainfo.plist`]: text(
      '<plist><dict><key>formatVersion</key><integer>3</integer></dict></plist>'
    ),
    [`${name}/glyphs/contents.plist`]: text(
      `<plist><dict>${contents}</dict></plist>`
    ),
  })
  const zip = zipSync({
    'F.designspace': text(
      `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="1" maximum="2" default="1"/></axes><sources><source filename="${source}"><location><dimension name="Weight" xvalue="1"/></location></source></sources></designspace>`
    ),
    ...makeUfo('A.ufo', '<key>a</key><string>a.glif</string>'),
    'A.ufo/glyphs/a.glif': text('<glyph name="a" format="2"/>'),
    ...makeUfo('Empty.ufo', ''),
  })
  return unpackZip([new File([zip as Uint8Array<ArrayBuffer>], 'F.zip')])
}

it('says which UFOs of a designspace are missing', async () => {
  await expect(
    importUfoWorkspace(await makeFamily('Gone.ufo'))
  ).rejects.toThrow('Gone.ufo')
})

it('opens a designspace whose UFOs have no glyphs yet', async () => {
  const { fontData } = await importUfoWorkspace(await makeFamily('Empty.ufo'))
  expect(Object.keys(fontData.sources!)).toHaveLength(1)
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
