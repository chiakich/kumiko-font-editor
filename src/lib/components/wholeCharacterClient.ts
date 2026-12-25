import type { DrawnCharacter } from '@/lib/components/glyphAssembly'
import type { WholeCharacter } from '@/lib/components/wholeCharacter'
import { createWorkerRpcClient } from '@/lib/workers/createWorkerRpcClient'
import type {
  OutlinesReply,
  WholeCharacterRequest,
  WholeCharacterResponse,
} from '@/workers/wholeCharacterWorker'

const client = createWorkerRpcClient<WholeCharacterResponse>({
  createWorker: () =>
    new Worker(
      new URL('../../workers/wholeCharacterWorker.ts', import.meta.url),
      { type: 'module' }
    ),
  getRequestId: (response) => response.requestId,
  toOutcome: (response) =>
    'whole' in response
      ? { status: 'success', value: response.whole }
      : { status: 'error', error: new Error(response.error) },
  workerErrorMessage: 'Putting the character together failed.',
})

interface WholeCharacterInput extends Pick<
  WholeCharacterRequest,
  'character' | 'masters' | 'verticalBox'
> {
  drawnCharacters: string[]
  loadCharacters: (
    characters: string[]
  ) => Promise<Array<Map<string, DrawnCharacter>>>
  signal: AbortSignal
}

export const requestWhole = async ({
  loadCharacters,
  drawnCharacters,
  signal,
  ...request
}: WholeCharacterInput) => {
  const { port1, port2 } = new MessageChannel()
  const answer = (reply: OutlinesReply) => port1.postMessage(reply)
  port1.onmessage = ({ data }: MessageEvent<string[]>) => {
    if (signal.aborted) return answer(null)
    void loadCharacters(data).then(
      (loaded) => answer(signal.aborted ? null : loaded),
      () => answer(null)
    )
  }
  try {
    return await client.request<WholeCharacter | null>(
      (requestId) => ({
        ...request,
        requestId,
        drawnCharacters: drawnCharacters.join(''),
        outlines: port2,
      }),
      { signal, transfer: [port2], onAbort: () => answer(null) }
    )
  } finally {
    // An aborted one still has to be told.
    if (!signal.aborted) port1.close()
  }
}
