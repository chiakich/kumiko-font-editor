// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process'
import { request } from 'node:http'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assistantTools } from '@/features/common/assistant/assistantTools'

const SITE = 'https://kumiko.chiaki.ch'

interface Message {
  id: number
  result?: Record<string, never> & { [key: string]: unknown }
  error?: { code: number }
}

let program: ChildProcess
let port = 0
let nextId = 0
const waiting = new Map<number, (message: Message) => void>()

const waitFor = (id: number) =>
  new Promise<Message>((resolve) => waiting.set(id, resolve))

const ask = (method: string, params?: unknown) =>
  new Promise<Message>((resolve) => {
    nextId += 1
    waiting.set(nextId, resolve)
    program.stdin!.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params })}\n`
    )
  })

const http = (
  method: string,
  path: string,
  {
    origin = SITE,
    host,
    token,
    body,
    atPort = port,
  }: {
    origin?: string | null
    host?: string
    token?: string
    body?: unknown
    atPort?: number
  } = {}
) =>
  new Promise<{ status: number; json: Record<string, unknown> | null }>(
    (resolve, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port: atPort,
          method,
          path,
          headers: {
            ...(origin ? { Origin: origin } : {}),
            ...(host ? { Host: host } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        },
        (response) => {
          let text = ''
          response.on('data', (chunk) => (text += String(chunk)))
          response.on('end', () =>
            resolve({
              status: response.statusCode!,
              json: text ? JSON.parse(text) : null,
            })
          )
        }
      )
      outgoing.on('error', reject)
      outgoing.end(body === undefined ? undefined : JSON.stringify(body))
    }
  )

// Other assistants on this computer may hold the first ports.
const findPort = async (client: string) => {
  for (let candidate = 47620; candidate < 47650; candidate += 1) {
    const answer = await http('GET', '/kumiko', { atPort: candidate }).catch(
      () => null
    )
    if (answer?.json?.client === client) return candidate
  }
  throw new Error('The program does not listen.')
}

const connect = async () => {
  const { json } = await http('GET', '/kumiko')
  const answer = await http('POST', '/connect', { body: { id: json!.id } })
  return answer.json!.token as string
}

beforeEach(async () => {
  program = spawn(process.execPath, ['public/mcp/kumiko-mcp.mjs'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  createInterface({ input: program.stdout! }).on('line', (line) => {
    for (const message of [JSON.parse(line)].flat() as Message[]) {
      waiting.get(message.id)?.(message)
      waiting.delete(message.id)
    }
  })
  const client = `test-${process.pid}-${nextId}`
  const { result } = await ask('initialize', {
    protocolVersion: '2025-06-18',
    clientInfo: { name: client },
  })
  expect(result?.protocolVersion).toBe('2025-06-18')
  port = await findPort(client)
})

afterEach(() => {
  program.kill()
})

describe('kumiko-mcp', () => {
  it('lets only the Kumiko site in', async () => {
    const statusOf = async (options: Parameters<typeof http>[2]) =>
      (await http('GET', '/kumiko', options)).status

    expect(await statusOf({})).toBe(200)
    expect(await statusOf({ origin: 'https://evil.example' })).toBe(403)
    expect(await statusOf({ origin: null })).toBe(403)
    expect(await statusOf({ host: `evil.example:${port}` })).toBe(403)
    expect((await http('POST', '/next')).status).toBe(409)
    await connect()
    expect((await http('POST', '/next', { token: 'guess' })).status).toBe(409)
  })

  it('asks the user to connect when no tab is there', async () => {
    const { result } = await ask('tools/call', { name: 'get_project' })

    expect(result?.isError).toBe(true)
    expect(JSON.stringify(result)).toContain('not connected')
  })

  it('passes a question to the tab and its answer back', async () => {
    const token = await connect()
    const next = http('POST', '/next', { token })
    const answer = ask('tools/call', {
      name: 'get_glyph',
      arguments: { glyph: '煙' },
    })
    const question = (await next).json!
    expect(question).toMatchObject({
      tool: 'get_glyph',
      arguments: { glyph: '煙' },
    })

    const result = { content: [{ type: 'text', text: '好' }] }
    await http('POST', '/answer', { token, body: { id: question.id, result } })

    expect((await answer).result).toEqual(result)
  })

  it('serves one tab at a time', async () => {
    const first = await connect()
    const poll = http('POST', '/next', { token: first })
    const second = await connect()

    expect((await poll).status).toBe(409)
    expect((await http('POST', '/next', { token: first })).status).toBe(409)
    const next = http('POST', '/next', { token: second })
    void ask('tools/call', { name: 'get_project' })
    expect((await next).status).toBe(200)
  })

  it('answers open questions when the tab disconnects', async () => {
    const token = await connect()
    const next = http('POST', '/next', { token })
    const answer = ask('tools/call', { name: 'get_project' })
    await next
    await http('POST', '/disconnect', { token })

    expect((await answer).result?.isError).toBe(true)
  })

  it('does not let the tab connect to another run than the listed one', async () => {
    const answer = await http('POST', '/connect', { body: { id: 'older' } })

    expect(answer.status).toBe(409)
  })

  it('answers open questions when the tab vanishes', async () => {
    const token = await connect()
    const next = http('POST', '/next', { token })
    const answer = ask('tools/call', { name: 'get_project' })
    await next

    expect((await answer).result?.isError).toBe(true)
  }, 15_000)

  it('reads line separators inside a text and batches', async () => {
    const first = waitFor(9001)
    program.stdin!.write(
      '{"jsonrpc":"2.0","id":9001,"method":"ping","params":{"a":"\u2028"}}\n'
    )
    expect((await first).result).toEqual({})

    const second = waitFor(9002)
    program.stdin!.write(
      '[{"jsonrpc":"2.0","method":"x"},{"jsonrpc":"2.0","id":9002,"method":"ping"}]\n'
    )
    expect((await second).result).toEqual({})
  })

  it('refuses unknown methods and tools', async () => {
    expect((await ask('resources/list')).error?.code).toBe(-32601)
    expect((await ask('tools/call', { name: 'erase' })).error?.code).toBe(
      -32602
    )
  })

  it('has the same tools as the app', async () => {
    const { result } = await ask('tools/list')
    const names = (result?.tools as unknown as { name: string }[]).map(
      ({ name }) => name
    )

    expect(names).toEqual(Object.keys(assistantTools))
  })
})
