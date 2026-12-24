import { distance } from '@/lib/curves/bezier'
import type { PenSample } from '@/lib/writing/samples'

const MOST = 1.25
const SOFTNESS = 4

// An Apple Pencil sends about 0.25 when writing and a Wacom pen about 0.45;
// both come out near the full weight, and pressing hard adds little.
const shareOfPressure = (pressure: number) =>
  MOST * (1 - Math.exp(-SOFTNESS * pressure))

const smoothStep = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

const SPEED_WINDOW = 40
const LIFT_WINDOW = 60
const FASTEST_SHARE = 0.75
const SLOWEST_SHARE = 1.06
const TIP = 0.06

const measureSpeeds = (samples: PenSample[]) => {
  const lengths = [0]
  for (let index = 1; index < samples.length; index += 1) {
    lengths.push(
      lengths[index - 1]! + distance(samples[index - 1]!, samples[index]!)
    )
  }
  const speedBetween = (from: number, to: number) => {
    const time = samples[to]!.time - samples[from]!.time
    return time > 0 ? (lengths[to]! - lengths[from]!) / time : null
  }
  let from = 0
  let to = 0
  const speeds = samples.map(({ time }, index) => {
    while (samples[from]!.time < time - SPEED_WINDOW) from += 1
    while (
      to < samples.length - 1 &&
      (to < index || samples[to]!.time < time + SPEED_WINDOW)
    ) {
      to += 1
    }
    // Compared with the way until there, so that what is drawn stays as it is.
    const usual = speedBetween(0, to)
    const speed = speedBetween(from, to)
    return usual && speed !== null ? speed / usual : 1
  })
  const last = samples.length - 1
  const lift = samples.findIndex(
    ({ time }) => time >= samples[last]!.time - LIFT_WINDOW
  )
  const usual = speedBetween(0, last)
  const atEnd = speedBetween(Math.min(lift, Math.max(0, last - 1)), last)
  return { lengths, speeds, liftSpeed: usual ? (atEnd ?? 0) / usual : 0 }
}

// How a brush would press: it sets down, runs thinner where it is fast, and
// ends in a point when it leaves the paper in motion or in a rest when it stops.
const simulate = (samples: PenSample[], weight: number) => {
  const { lengths, speeds, liftSpeed } = measureSpeeds(samples)
  const total = lengths.at(-1)!
  const flick = smoothStep(0.3, 0.8, liftSpeed)
  const taper = Math.min(total * 0.45, weight * (1 + 1.6 * flick)) || 1
  const rest = weight * 0.45
  return samples.map((_, index) => {
    const done = lengths[index]!
    const left = total - done
    const body = Math.min(
      SLOWEST_SHARE,
      Math.max(FASTEST_SHARE, 1 + 0.25 * (1 - speeds[index]!))
    )
    const near = done / rest
    const start =
      1 - 0.35 * Math.exp(-2.5 * near) + 0.12 * near * Math.exp(1 - near)
    const off = left / rest
    const stop = 1 + 0.07 * Math.exp(-off * off)
    const ahead = Math.min(1, left / taper)
    const point = TIP + (1 - TIP) * ahead * (2 - ahead)
    return body * start * (stop + (point - stop) * flick)
  })
}

// How wide the stroke is at every sample, as a share of its weight.
export const listShares = (
  samples: PenSample[],
  source: 'even' | 'pen' | 'simulated',
  weight: number
): number[] => {
  if (source === 'even' || samples.length === 0) return samples.map(() => 1)
  return source === 'pen'
    ? samples.map(({ pressure }) => shareOfPressure(pressure))
    : simulate(samples, weight)
}
