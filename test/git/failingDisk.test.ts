import { describe, expect, it } from 'vitest'
import git from 'isomorphic-git'
import { createGitFs } from '@/lib/git/gitFileSystem'
import {
  createFailingDisk,
  killAtEveryStep,
  type FailingDisk,
} from './failingDisk'

const bytes = (text: string) => new TextEncoder().encode(text)
const textOf = async ({ store }: FailingDisk, path: string) => {
  const data = await store.readFile(path)
  return data && new TextDecoder().decode(data)
}

describe('a disk that fails on command', () => {
  it('is an ordinary disk until then', async () => {
    const disk = createFailingDisk()
    await disk.store.writeFile('/a/b.txt', bytes('hello'))
    expect(await textOf(disk, 'a/b.txt')).toBe('hello')
    expect(await disk.store.listDir('a')).toEqual([
      { name: 'b.txt', kind: 'file' },
    ])
    expect(await disk.store.deleteFile('a/b.txt')).toBe(true)
    expect(await disk.store.readFile('a/b.txt')).toBeNull()
  })

  it('runs full in the middle of a file', async () => {
    const disk = createFailingDisk()
    await disk.store.writeFile('a', bytes('1234'))
    disk.leaveFree(3)
    await disk.store.writeFile('b', bytes('12'))
    await expect(disk.store.writeFile('a', bytes('123456'))).rejects.toThrow(
      'ENOSPC'
    )
    expect(await textOf(disk, 'a')).toBe('12345')

    await disk.store.deleteFile('b')
    await disk.store.writeFile('a', bytes('1234567'))
    expect(await textOf(disk, 'a')).toBe('1234567')
  })

  it('refuses a locked file only', async () => {
    const disk = createFailingDisk()
    disk.lock('/a')
    await expect(disk.store.writeFile('a', bytes('1'))).rejects.toMatchObject({
      code: 'EBUSY',
    })
    await disk.store.writeFile('b', bytes('1'))
    disk.unlock('a')
    await disk.store.writeFile('a', bytes('1'))
  })

  it('refuses to change what is read-only', async () => {
    const disk = createFailingDisk()
    await disk.store.writeFile('dir/a', bytes('1'))
    disk.makeReadOnly('dir')
    for (const change of [
      () => disk.store.writeFile('dir/a', bytes('2')),
      () => disk.store.deleteFile('dir/a'),
      () => disk.store.makeDir('dir/new'),
      () => disk.store.removeDir('dir', { recursive: true }),
    ]) {
      await expect(change()).rejects.toMatchObject({ code: 'EROFS' })
    }
    expect(await textOf(disk, 'dir/a')).toBe('1')
    await disk.store.writeFile('dir2', bytes('1'))
  })

  it('comes back with everything after it was ejected', async () => {
    const disk = createFailingDisk()
    await disk.store.writeFile('a', bytes('1'))
    disk.eject()
    await expect(disk.store.readFile('a')).rejects.toMatchObject({
      code: 'EIO',
    })
    disk.insert()
    expect(await textOf(disk, 'a')).toBe('1')
  })

  it.each([
    [false, 'old'],
    [true, 'ne'],
  ])('stops at a step, torn: %s', async (tears, left) => {
    const disk = createFailingDisk()
    await disk.store.writeFile('a', bytes('old'))
    disk.killAtStep(2, { tears })
    await disk.store.writeFile('b', bytes('1'))
    await expect(disk.store.writeFile('a', bytes('new!'))).rejects.toThrow()
    await expect(disk.store.readFile('a')).rejects.toThrow()
    disk.restart()
    expect(await textOf(disk, 'a')).toBe(left)
    expect(await textOf(disk, 'b')).toBe('1')
  })

  it('stops a piece of work at each of its steps', async () => {
    const seen: Array<string | null> = []
    const steps = await killAtEveryStep(
      ({ store }) => store.writeFile('a', bytes('0')),
      async ({ store }) => {
        await store.writeFile('a', bytes('1'))
        await store.writeFile('a', bytes('2'))
      },
      async (disk) => {
        seen.push(await textOf(disk, 'a'))
      }
    )
    expect(steps).toBe(2)
    expect(seen).toEqual(['0', '1'])
  })

  it('passes on other errors of the work', async () => {
    await expect(
      killAtEveryStep(
        async () => {},
        async () => {
          throw new Error('its own')
        },
        async () => {}
      )
    ).rejects.toThrow('its own')
  })
})

const DIR = '/repo'
const author = { name: 'A', email: 'a@example.com', timestamp: 1 }
const commitText = async ({ store }: FailingDisk, text: string) => {
  const fs = createGitFs(store)
  await fs.promises.writeFile(`${DIR}/a.txt`, text)
  await git.add({ fs, dir: DIR, filepath: 'a.txt' })
  return git.commit({ fs, dir: DIR, message: text, author })
}

const stopCommit = async (tears: boolean) => {
  const problems: string[] = []
  const steps = await killAtEveryStep(
    async (disk) => {
      const fs = createGitFs(disk.store)
      await git.init({ fs, dir: DIR, defaultBranch: 'main' })
      await commitText(disk, 'one')
    },
    (disk) => commitText(disk, 'two'),
    async (disk, step) => {
      const fs = createGitFs(disk.store)
      const readText = async (oid: string) => {
        const { blob } = await git.readBlob({
          fs,
          dir: DIR,
          oid,
          filepath: 'a.txt',
        })
        return new TextDecoder().decode(blob)
      }
      try {
        const [head] = await git.log({ fs, dir: DIR, depth: 1 })
        expect(`${await readText(head!.oid)}\n`).toBe(head!.commit.message)
        expect(await readText(await commitText(disk, 'two'))).toBe('two')
      } catch (error) {
        problems.push(`${step}: ${String(error)}`)
      }
    },
    { tears }
  )
  expect(steps).toBeGreaterThan(5)
  expect(problems).toEqual([])
}

describe('a commit that is stopped', () => {
  it('leaves the commit before or the new one, and can be made again', () =>
    stopCommit(false))

  // Files are written in place, and git alone cannot get over half a file.
  // `withRepairedGitFolder` does, see tornGitFolder.test.ts.
  it.fails('does so when the file being written is torn', () =>
    stopCommit(true)
  )
})
