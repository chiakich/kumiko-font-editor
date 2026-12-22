import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { addMasterToProject } from '@/lib/project/addMasterFromBinary'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { plist } = await import('./collaborationHarness')
const { BASE, glif, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const LIGHT = 'Light.ufo/fontinfo.plist'
const BOLD = 'Bold.ufo/fontinfo.plist'

const info = (style: string, xHeight: number, weight: number, extra = '') =>
  plist(
    `<dict>
    <key>ascender</key><integer>880</integer>
    <key>familyName</key><string>Test</string>
    <key>openTypeOS2WeightClass</key><integer>${weight}</integer>
    <key>styleName</key><string>${style}</string>
    <key>unitsPerEm</key><integer>1000</integer>
    <key>xHeight</key><integer>${xHeight}</integer>${extra}
  </dict>`
  )

const FILES = {
  ...BASE,
  [LIGHT]: info('Light', 480, 300),
  [BOLD]: info(
    'Bold',
    520,
    700,
    '<key>openTypeOS2Panose</key><array><integer>2</integer></array>'
  ),
}

it('keeps what each master says about itself', async () => {
  const project = await setup('unedited', {}, FILES)
  await project.setWidth('A', 'Light', 640)
  // Kerning, features and settings all send the font info along.
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord('unedited'))!,
    syncDirty: 1,
  })
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toBe(FILES[LIGHT])
  expect(sent[BOLD]).toBe(FILES[BOLD])
})

it('writes an edited value to every master, and only that', async () => {
  const project = await setup('edited', {}, FILES)
  const record = (await loadKumikoProjectRecord('edited'))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    fontInfo: { ...record.fontInfo!, designer: 'Someone' },
  })
  const sent = await project.filesAt(await project.send())
  for (const [path, xHeight, weight] of [
    [LIGHT, 480, 300],
    [BOLD, 520, 700],
  ] as const) {
    expect(sent[path]).toContain('<string>Someone</string>')
    expect(sent[path]).toContain(`<integer>${xHeight}</integer>`)
    expect(sent[path]).toContain(`<integer>${weight}</integer>`)
  }
})

const edit = async (projectId: string, designer: string) => {
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    fontInfo: { ...record.fontInfo!, designer },
  })
}

it('keeps an edit that was sent when only one master is pulled', async () => {
  const project = await setup('pulled', {}, FILES)
  await edit('pulled', 'First')
  const sent = await project.send()
  const files = await project.filesAt(sent)
  heads.set(
    'owner/repo:main',
    await project.commit({ [LIGHT]: files[LIGHT]!.replace('880', '900') }, sent)
  )
  await project.pull()
  const again = await project.filesAt(await project.send())
  expect(again[BOLD]).toBe(files[BOLD])
  expect(again[LIGHT]).toContain('<integer>900</integer>')

  await edit('pulled', 'Second')
  const last = await project.filesAt(await project.send())
  for (const path of [LIGHT, BOLD]) {
    expect(last[path]).toContain('<string>Second</string>')
    expect(last[path]).not.toContain('<string>First</string>')
  }
})

it('reads the settings of the project from the default master', async () => {
  const boldFirst = Object.fromEntries(
    Object.entries(FILES).sort(([left], [right]) => (left < right ? -1 : 1))
  )
  const project = await setup('order', {}, boldFirst)
  const before = (await loadKumikoProjectRecord('order'))!
  heads.set(
    'owner/repo:main',
    await project.commit(
      { [BOLD]: FILES[BOLD]!.replace('700', '800') },
      project.base
    )
  )
  await project.pull()
  const after = (await loadKumikoProjectRecord('order'))!
  expect(after.sourceData!.ufo!.ufos![0]!.relativePath).toBe('Bold.ufo')
  expect(after.fontInfo).toEqual(before.fontInfo)
  expect(after.lineMetricsHorizontalLayout).toEqual(
    before.lineMetricsHorizontalLayout
  )
  await project.setWidth('A', 'Light', 640)
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toBe(FILES[LIGHT])
  expect(sent[BOLD]).toContain('<integer>800</integer>')
})

const kerning = (value: number, first = 'A') =>
  plist(
    `<dict><key>${first}</key><dict><key>B</key><integer>${value}</integer></dict></dict>`
  )

it('still knows the default master after the axis gets another default', async () => {
  const files = {
    ...FILES,
    'Font.designspace': BASE['Font.designspace']!.replace(
      'default="100"',
      'default="700"'
    ),
    'Light.ufo/kerning.plist': kerning(-10),
    'Bold.ufo/kerning.plist': kerning(-50),
  }
  expect(files['Font.designspace']).toContain('default="700"')
  const project = await setup('axis', {}, files)
  const record = (await loadKumikoProjectRecord('axis'))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    axes: {
      ...record.axes!,
      axes: record.axes!.axes.map((axis) => ({ ...axis, defaultValue: 100 })),
    },
  })
  const sent = await project.send()
  heads.set(
    'owner/repo:main',
    await project.commit(
      {
        [LIGHT]: FILES[LIGHT]!.replace('880', '900'),
        'Light.ufo/kerning.plist': kerning(-20),
      },
      sent
    )
  )
  await project.pull()
  await edit('axis', 'Next')
  const last = await project.filesAt(await project.send())
  expect(last['Light.ufo/kerning.plist']).toContain('-20')
  expect(last['Bold.ufo/kerning.plist']).toContain('-50')
  expect(last[LIGHT]).toContain('<integer>300</integer>')
  expect(last[BOLD]).toContain('<integer>700</integer>')
  expect(last[BOLD]).toContain('<string>Next</string>')
})

it('does not take an unsent edit for what a master says', async () => {
  const project = await setup('discarded', {}, FILES)
  await edit('discarded', 'Mine')
  heads.set(
    'owner/repo:main',
    await project.commit(
      { [LIGHT]: FILES[LIGHT]!.replace('880', '900') },
      project.base
    )
  )
  await project.pull({ [LIGHT]: 'takeRemote' })
  const sent = await project.filesAt(await project.send())
  expect(sent[BOLD]).toBe(FILES[BOLD])

  await edit('discarded', 'Later')
  const last = await project.filesAt(await project.send())
  expect(last[LIGHT]).toContain('<string>Later</string>')
  expect(last[BOLD]).toContain('<string>Later</string>')
})

it('renames the family of every master after a pull', async () => {
  const withoutFamily = (path: string) =>
    FILES[path]!.replace(/<key>familyName<\/key><string>Test<\/string>/, '')
  const files = {
    ...FILES,
    [LIGHT]: withoutFamily(LIGHT),
    [BOLD]: withoutFamily(BOLD),
  }
  const project = await setup('family', {}, files)
  heads.set(
    'owner/repo:main',
    await project.commit(
      { [LIGHT]: files[LIGHT]!.replace('880', '900') },
      project.base
    )
  )
  await project.pull()
  const record = (await loadKumikoProjectRecord('family'))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    fontInfo: { ...record.fontInfo!, familyName: 'New Name' },
  })
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toContain('<string>New Name</string>')
  expect(sent[BOLD]).toContain('<string>New Name</string>')
})

it.each(['Light', 'Bold'])(
  'keeps a kerning group only %s has after a pull',
  async (master) => {
    const id = `group-${master}`
    const project = await setup(id, {}, FILES)
    const groups = plist(
      '<dict><key>public.kern1.X</key><array><string>A</string></array></dict>'
    )
    heads.set(
      'owner/repo:main',
      await project.commit(
        {
          [`${master}.ufo/groups.plist`]: groups,
          [`${master}.ufo/kerning.plist`]: kerning(-77, 'public.kern1.X'),
        },
        project.base
      )
    )
    await project.pull()
    await edit(id, 'Next')
    const sha = await project.send()
    const sent = await project.filesAt(sha)
    expect(sent[`${master}.ufo/groups.plist`]).toContain('public.kern1.X')
    expect(sent[`${master}.ufo/kerning.plist`]).toContain('-77')
    // The default master changing its groups must not lose those of the other.
    heads.set(
      'owner/repo:main',
      await project.commit(
        {
          'Light.ufo/groups.plist': plist(
            '<dict><key>public.kern1.Y</key><array><string>B</string></array></dict>'
          ),
          'Light.ufo/kerning.plist': kerning(-5, 'public.kern1.Y'),
        },
        sha
      )
    )
    await project.pull()
    const record = (await loadKumikoProjectRecord(id))!
    const known = new Set(record.kerningGroups!.map((group) => group.id))
    const pairs = [
      ...record.kerningPairs!,
      ...Object.values(record.kerningPairsByMaster!).flat(),
    ]
    for (const { left } of pairs) {
      if (left.kind === 'class') expect(known).toContain(left.classId)
    }
    expect([...known].join()).toContain('Y')
  }
)

it('sends an edit left out of one master after a pull', async () => {
  const project = await setup('partial', {}, FILES)
  await edit('partial', 'Mine')
  const sent = await project.send([BOLD])
  heads.set(
    'owner/repo:main',
    await project.commit({ 'Light.ufo/glyphs/C.glif': glif('C', 432) }, sent)
  )
  await project.pull()
  const rest = await project.filesAt(await project.send())
  expect(rest[LIGHT]).toContain('<string>Mine</string>')
  expect(rest[BOLD]).toContain('<string>Mine</string>')
})

it('keeps masters apart when a pull takes two steps', async () => {
  const project = await setup('steps', {}, FILES)
  await project.setWidth('A', 'Light', 640)
  await edit('steps', 'Mine')
  heads.set(
    'owner/repo:main',
    await project.commit(
      {
        'Light.ufo/glyphs/A.glif': glif('A', 700),
        [LIGHT]: FILES[LIGHT]!.replace('880', '930'),
      },
      project.base
    )
  )
  const first = await project.pull({ [LIGHT]: 'takeRemote' })
  expect(first.remainingConflicts).toBe(1)
  await project.pull({
    'Light.ufo/glyphs/A.glif': 'takeRemote',
    [LIGHT]: 'keepLocal',
  })
  await edit('steps', 'Next')
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toContain('<integer>930</integer>')
  expect(sent[BOLD]).toContain('<integer>880</integer>')
  expect(sent[BOLD]).toContain('<string>Next</string>')
})

const groupPlists = (groups: Record<string, string[]>, value = -77) => {
  const [first] = Object.keys(groups).slice(-1)
  return {
    groups: plist(
      `<dict>${Object.entries(groups)
        .map(
          ([name, glyphs]) =>
            `<key>public.kern1.${name}</key><array>${glyphs.map((glyph) => `<string>${glyph}</string>`).join('')}</array>`
        )
        .join('')}</dict>`
    ),
    kerning: kerning(value, `public.kern1.${first}`),
  }
}

it.each([
  ['changed', { O: ['C'], X: ['A', 'D'] }],
  ['renamed', { O: ['C'], W: ['A'] }],
  ['removed', { O: ['C'] }],
])('follows a group of the other master that was %s', async (id, after) => {
  const light = groupPlists({ O: ['C'] }, -10)
  const before = groupPlists({ O: ['C'], X: ['A'] })
  const project = await setup(
    id,
    {},
    {
      ...FILES,
      'Light.ufo/groups.plist': light.groups,
      'Light.ufo/kerning.plist': light.kerning,
      'Bold.ufo/groups.plist': before.groups,
      'Bold.ufo/kerning.plist': before.kerning,
    }
  )
  const next = groupPlists(after)
  heads.set(
    'owner/repo:main',
    await project.commit(
      {
        'Bold.ufo/groups.plist': next.groups,
        'Bold.ufo/kerning.plist': next.kerning,
      },
      project.base
    )
  )
  await project.pull()
  await edit(id, 'Next')
  const sent = await project.filesAt(await project.send())
  const groups = parseXmlPlist(sent['Bold.ufo/groups.plist']!)
  expect(groups).toEqual(parseXmlPlist(next.groups))
  expect(parseXmlPlist(sent['Bold.ufo/kerning.plist']!)).toEqual(
    parseXmlPlist(next.kerning)
  )
})

it('keeps what the current version says in a master main did not change', async () => {
  const plists = (names: string[]) =>
    groupPlists(Object.fromEntries(names.map((name) => [name, [name]])))
  const files = {
    ...FILES,
    'Light.ufo/groups.plist': plists(['C']).groups,
    'Bold.ufo/groups.plist': plists(['C']).groups,
  }
  const ours = plists(['C', 'A'])
  const project = await setup(
    'version',
    {
      [BOLD]: FILES[BOLD].replace('880', '950'),
      'Bold.ufo/groups.plist': ours.groups,
      'Bold.ufo/kerning.plist': ours.kerning,
    },
    files
  )
  await project.switchTo('other', false)
  heads.set(
    'owner/repo:main',
    await project.commit(
      {
        [LIGHT]: FILES[LIGHT].replace('880', '900'),
        'Light.ufo/groups.plist': plists(['C', 'D']).groups,
      },
      project.base
    )
  )
  await project.pull()
  await edit('version', 'Next')
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toContain('<integer>900</integer>')
  expect(sent[BOLD]).toContain('<integer>950</integer>')
  expect(sent['Bold.ufo/groups.plist']).toContain('public.kern1.A')
  expect(sent['Bold.ufo/kerning.plist']).toContain('-77')
})

it('keeps a sent edit of the other master until it is merged', async () => {
  const project = await setup('unmerged', {}, FILES)
  await edit('unmerged', 'Mine')
  await project.send()
  heads.set(
    'owner/repo:main',
    await project.commit(
      {
        [LIGHT]: FILES[LIGHT].replace(
          '<key>styleName',
          '<key>openTypeNameDesigner</key><string>Theirs</string><key>styleName'
        ),
      },
      project.base
    )
  )
  await project.pull({ [LIGHT]: 'takeRemote' })
  const record = (await loadKumikoProjectRecord('unmerged'))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    fontInfo: { ...record.fontInfo!, trademark: 'TM' },
  })
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toContain('<string>Theirs</string>')
  expect(sent[BOLD]).toContain('<string>Mine</string>')
  expect(sent[BOLD]).toContain('<string>TM</string>')
})

it.each([true, false])(
  'keeps the style name of an added master (sent: %s)',
  async (isSent) => {
    const id = `added-${isSent}`
    const project = await setup(id, {}, FILES)
    await addMasterToProject({
      projectId: id,
      now: 2,
      method: 'copy',
      baseSourceId: 'Light',
      source: { id: 'source-x', name: 'Extra', location: { Weight: 400 } },
    } as Parameters<typeof addMasterToProject>[0])
    if (isSent) await project.send()
    heads.set(
      'owner/repo:main',
      await project.commit(
        { [LIGHT]: FILES[LIGHT].replace('Light', 'Thin') },
        project.base
      )
    )
    await project.pull()
    await edit(id, 'Next')
    const sent = await project.filesAt(await project.send())
    expect(sent['Extra.ufo/fontinfo.plist']).toContain('<string>Extra</string>')
    expect(sent['Extra.ufo/fontinfo.plist']).toContain('<string>Next</string>')
  }
)
