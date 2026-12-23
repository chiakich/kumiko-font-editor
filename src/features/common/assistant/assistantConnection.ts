import { create } from 'zustand'

// The program that the AI assistant runs: public/mcp/kumiko-mcp.mjs
const VERSION = 1
const FIRST_PORT = 47620
const PORT_COUNT = 10
const SEARCH_SETTLE_MS = 700
const RETRY_MS = 1000
const MAX_RETRIES = 10
const SESSION_KEY = 'kumiko.assistant'

export interface AssistantProgram {
  port: number
  id: string
  version: number
  client: string
  folder: string
}

export type AssistantState =
  | { status: 'off'; reason?: 'lost' | 'taken' }
  | { status: 'connecting' | 'on'; program: AssistantProgram }

interface ToolCall {
  id: number
  tool: string
  arguments: Record<string, unknown>
}

export const useAssistantStore = create<AssistantState>(() => ({
  status: 'off',
}))

const setState = (state: AssistantState) =>
  useAssistantStore.setState(state, true)

const addressOf = ({ port }: Pick<AssistantProgram, 'port'>) =>
  `http://127.0.0.1:${port}`

const readProgram = async (
  port: number,
  signal: AbortSignal
): Promise<AssistantProgram> => {
  const response = await fetch(`${addressOf({ port })}/kumiko`, { signal })
  const { app, ...program } = await response.json()
  if (app !== 'kumiko-mcp') {
    throw new Error(`Port ${port} belongs to another program.`)
  }
  return { ...program, port }
}

export const isSupportedProgram = ({ version }: AssistantProgram) =>
  version === VERSION

// The browser may first ask the user whether this site may reach local
// programs, so only what follows the first answer has a time limit.
export const findAssistantPrograms = async (signal: AbortSignal) => {
  const programs: AssistantProgram[] = []
  const search = new AbortController()
  const stop = () => search.abort()
  signal.addEventListener('abort', stop)
  await Promise.allSettled(
    Array.from({ length: PORT_COUNT }, async (_, index) => {
      programs.push(await readProgram(FIRST_PORT + index, search.signal))
      setTimeout(stop, SEARCH_SETTLE_MS)
    })
  )
  signal.removeEventListener('abort', stop)
  return programs.sort((left, right) => left.port - right.port)
}

let current: AbortController | null = null

const post = (
  program: AssistantProgram,
  path: string,
  token: string,
  init: RequestInit = {}
) =>
  fetch(addressOf(program) + path, {
    method: 'POST',
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  })

const answerCall = async (
  program: AssistantProgram,
  token: string,
  call: ToolCall
) => {
  const { runAssistantTool } =
    await import('@/features/common/assistant/assistantTools')
  const result = await runAssistantTool(call.tool, call.arguments)
  await post(program, '/answer', token, {
    body: JSON.stringify({ id: call.id, result }),
  })
}

const serve = async (
  program: AssistantProgram,
  token: string,
  { signal }: AbortController
) => {
  let failures = 0
  while (!signal.aborted) {
    try {
      const response = await post(program, '/next', token, { signal })
      if (response.status === 409) {
        return 'taken'
      }
      if (!response.ok) {
        throw new Error(`The assistant answered ${response.status}.`)
      }
      failures = 0
      if (response.status === 200) {
        answerCall(program, token, await response.json()).catch(console.warn)
      }
    } catch {
      failures += 1
      if (failures > MAX_RETRIES) {
        return 'lost'
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    }
  }
  return undefined
}

export const connectAssistant = async (program: AssistantProgram) => {
  current?.abort()
  const connection = new AbortController()
  current = connection
  setState({ status: 'connecting', program })
  try {
    const response = await fetch(`${addressOf(program)}/connect`, {
      method: 'POST',
      signal: connection.signal,
    })
    const { token } = await response.json()
    connection.signal.addEventListener('abort', () => {
      post(program, '/disconnect', token).catch(() => undefined)
    })
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(program))
    setState({ status: 'on', program })
    const reason = await serve(program, token, connection)
    if (current === connection) {
      endConnection(reason)
    }
  } catch {
    if (current === connection) {
      endConnection('lost')
    }
  }
}

const endConnection = (reason?: 'lost' | 'taken') => {
  current = null
  sessionStorage.removeItem(SESSION_KEY)
  setState({ status: 'off', reason })
}

export const disconnectAssistant = () => {
  current?.abort()
  endConnection()
}

// After a reload the same tab goes on with the same run of the program.
export const resumeAssistant = async () => {
  const stored = sessionStorage.getItem(SESSION_KEY)
  if (!stored || current) {
    return
  }
  try {
    const { port, id } = JSON.parse(stored) as AssistantProgram
    const program = await readProgram(port, AbortSignal.timeout(5000))
    if (program.id === id && !current) {
      await connectAssistant(program)
      return
    }
  } catch {
    // The program has ended.
  }
  sessionStorage.removeItem(SESSION_KEY)
}
