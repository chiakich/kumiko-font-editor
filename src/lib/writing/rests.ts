import { distance } from '@/lib/curves/bezier'
import type { PenSample } from '@/lib/writing/samples'

// Where the pen stood still for a while.
export interface Rest {
  // From when to when, in milliseconds.
  from: number
  to: number
  // The hardest that was pressed meanwhile.
  pressure: number
}

const SHORTEST = 60

// Shake is how far a hand moves without meaning to.
export const findRests = (samples: PenSample[], shake: number): Rest[] => {
  const rests: Rest[] = []
  let index = 0
  while (index < samples.length) {
    const start = samples[index]!
    let pressure = start.pressure
    let next = index + 1
    while (next < samples.length && distance(start, samples[next]!) <= shake) {
      pressure = Math.max(pressure, samples[next]!.pressure)
      next += 1
    }
    const to = samples[next - 1]!.time
    if (to - start.time >= SHORTEST) {
      rests.push({ from: start.time, to, pressure })
      index = next
    } else {
      index += 1
    }
  }
  return rests
}
