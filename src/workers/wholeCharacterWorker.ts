import type { FontVerticalBox } from '@/lib/components/componentAssembly'
import type { DrawnCharacter } from '@/lib/components/glyphAssembly'
import {
  suggestWhole,
  type WholeCharacter,
  type WholeMaster,
} from '@/lib/components/wholeCharacter'
import { getGlyphwikiCompositionMap } from '@/lib/glyph/glyphwikiComposition'
import {
  canonicalizeComponent,
  getGlyphwikiVariantMap,
} from '@/lib/glyph/glyphwikiVariants'

export interface WholeCharacterRequest {
  requestId: number
  character: string
  drawnCharacters: string
  masters: WholeMaster[]
  verticalBox: FontVerticalBox
  // Asked for outlines, which are only known to the page.
  outlines: MessagePort
}

export type OutlinesReply = Array<Map<string, DrawnCharacter>> | null

export type WholeCharacterResponse =
  | { requestId: number; whole: WholeCharacter | null }
  | { requestId: number; error: string }

const NOT_WANTED = 'No longer needed.'

const reply = (response: WholeCharacterResponse) =>
  (self as DedicatedWorkerGlobalScope).postMessage(response)

const suggest = async ({
  requestId,
  outlines,
  drawnCharacters,
  ...request
}: WholeCharacterRequest) => {
  let isWanted = true
  let receive: (reply: OutlinesReply) => void = () => undefined
  outlines.onmessage = ({ data }: MessageEvent<OutlinesReply>) => {
    isWanted &&= data !== null
    receive(data)
  }
  try {
    const [compositionMap, variantMap] = await Promise.all([
      getGlyphwikiCompositionMap(),
      getGlyphwikiVariantMap(),
    ])
    const whole = await suggestWhole({
      ...request,
      compositionMap,
      drawnCharacters: Array.from(drawnCharacters),
      toForm: (part) => canonicalizeComponent(variantMap, part),
      loadCharacters: (characters) =>
        new Promise((resolve, reject) => {
          receive = (reply) =>
            reply ? resolve(reply) : reject(new Error(NOT_WANTED))
          if (isWanted) outlines.postMessage(characters)
          else receive(null)
        }),
      // Dense characters take seconds, and the next one should not wait.
      pause: async () => {
        await new Promise((resolve) => setTimeout(resolve))
        if (!isWanted) throw new Error(NOT_WANTED)
      },
    })
    reply({ requestId, whole })
  } catch (error) {
    reply({
      requestId,
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    outlines.close()
  }
}

self.onmessage = ({ data }: MessageEvent<WholeCharacterRequest>) => {
  void suggest(data)
}
