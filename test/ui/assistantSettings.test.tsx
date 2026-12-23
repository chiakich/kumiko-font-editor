// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AssistantSettings } from '@/features/common/assistant/AssistantSettings'
import {
  disconnectAssistant,
  rememberAssistant,
  resumeAssistant,
  useAssistantStore,
} from '@/features/common/assistant/assistantConnection'
import { canAssistantWrite } from '@/features/common/assistant/assistantPermission'
import { renderWithProviders } from './renderWithProviders'

const requests: string[] = []
let version = 3
let nextStatus: number | null = null

const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status })

const fakeFetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const { port, pathname } = new URL(String(input))
  if (port !== '47621') return Promise.reject(new TypeError('refused'))
  requests.push(pathname)
  if (pathname === '/kumiko') {
    return Promise.resolve(
      answer(200, {
        app: 'kumiko-mcp',
        version,
        id: 'run',
        client: 'claude-code',
        folder: 'my-font',
      })
    )
  }
  if (pathname === '/connect') {
    return Promise.resolve(answer(200, { token: 'secret' }))
  }
  if (pathname === '/next' && nextStatus === null) {
    return new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener('abort', () => reject(new Error('abort')))
    )
  }
  return Promise.resolve(answer(nextStatus ?? 204))
}

beforeEach(() => {
  requests.length = 0
  version = 3
  nextStatus = null
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

afterEach(() => {
  act(disconnectAssistant)
  vi.unstubAllGlobals()
})

const search = async () => {
  const user = userEvent.setup()
  renderWithProviders(<AssistantSettings />)
  await user.click(screen.getByRole('button', { name: '連接' }))
  await screen.findByText('claude-code · my-font', undefined, { timeout: 3000 })
  return user
}

it('reads nothing until the user allows it, and stops on disconnect', async () => {
  const user = await search()
  expect(requests).toEqual(['/kumiko'])

  await user.click(screen.getByRole('button', { name: '允許讀取' }))
  await screen.findByText('已連接 claude-code（my-font）')
  expect(requests).toEqual(['/kumiko', '/connect', '/next'])

  await user.click(screen.getByRole('button', { name: '中斷連接' }))
  expect(screen.getByRole('button', { name: '連接' })).toBeInTheDocument()
  expect(requests.at(-1)).toBe('/disconnect')
  expect(sessionStorage).toHaveLength(0)
})

it('goes on after a reload but not in a copy of the tab', async () => {
  const user = await search()
  await user.click(screen.getByRole('button', { name: '允許讀取' }))
  await screen.findByText('已連接 claude-code（my-font）')
  expect(sessionStorage).toHaveLength(0)

  rememberAssistant()
  act(disconnectAssistant)
  act(() => void resumeAssistant())

  await screen.findByText('已連接 claude-code（my-font）')
  expect(sessionStorage).toHaveLength(0)
})

it('goes on after two quick reloads', async () => {
  const stored = JSON.stringify({ port: 47621, id: 'run' })
  sessionStorage.setItem('kumiko.assistant', stored)

  const resumed = resumeAssistant()
  expect(sessionStorage).toHaveLength(0)
  rememberAssistant()

  expect(sessionStorage.getItem('kumiko.assistant')).toBe(stored)
  await act(() => resumed)
  sessionStorage.clear()
})

it('does not go on with an outdated program', async () => {
  sessionStorage.setItem(
    'kumiko.assistant',
    JSON.stringify({ port: 47621, id: 'run' })
  )
  version = 0

  await resumeAssistant()

  expect(requests).toEqual(['/kumiko'])
})

it('notices that another tab took over', async () => {
  const user = await search()
  nextStatus = 409
  await user.click(screen.getByRole('button', { name: '允許讀取' }))

  await waitFor(() =>
    expect(useAssistantStore.getState()).toEqual({
      status: 'off',
      reason: 'taken',
    })
  )
})

it('does not connect to another version of the program', async () => {
  version = 2
  await search()

  expect(screen.queryByRole('button', { name: '允許讀取' })).toBeNull()
  expect(screen.getByText(/版本不同/)).toBeInTheDocument()
})

it('lets the assistant add glyphs only until the user disconnects', async () => {
  const user = await search()
  await user.click(screen.getByRole('button', { name: '允許讀取' }))
  await screen.findByText('已連接 claude-code（my-font）')
  expect(canAssistantWrite()).toBe(false)

  await user.click(screen.getByRole('checkbox', { name: '允許新增字形' }))
  expect(canAssistantWrite()).toBe(true)

  await user.click(screen.getByRole('button', { name: '中斷連接' }))
  expect(canAssistantWrite()).toBe(false)
})
