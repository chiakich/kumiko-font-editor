import { distance } from '@/lib/curves/bezier'
import type { Rest } from '@/lib/writing/rests'
import type { PenSample } from '@/lib/writing/samples'

const MOST = 1.15
const SOFTNESS = 7

// An Apple Pencil sends about 0.25 when writing and a Wacom pen about 0.45;
// both come out near the full weight, and pressing hard adds little.
const shareOfPressure = (pressure: number) =>
  MOST * (1 - Math.exp(-SOFTNESS * pressure))

const clamp = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value))

const smoothStep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

// In milliseconds.
const CALM_TIME = 25
const STEADY_TIME = 80
const RESTING = [45, 75] as const
// How the stroke ends is told by its last milliseconds, but no fewer than a slow
// hand takes for this much of the weight. While drawing, the tip has to stay calm.
const ENDING = {
  lifted: { time: 55, way: 0.3 },
  drawing: { time: 70, way: 0.5 },
}
// In weights per millisecond.
const CREEPING = [0.001, 0.003] as const
const FASTEST = -0.25
const SLOWEST = 0.06
const TIP = 0.06
// How many places a rest counts for, more than there are around it.
const REST_MASS = 200

// A straight line through what lies near each place, which counts less the
// further off it is: its value and slope there. Unlike a mean it keeps the ends
// as they are.
const fitNearby = (
  places: number[],
  values: number[],
  reachAt: (index: number) => number,
  ahead: number,
  // How much each place counts.
  masses: number[]
) =>
  places.map((place, index) => {
    const reach = reachAt(index)
    const until = place + Math.min(ahead, reach)
    const own = values[index]!
    let sum = 0
    let sumX = 0
    let sumXX = 0
    let sumY = 0
    let sumXY = 0
    let at = index
    while (at > 0 && places[at - 1]! > place - reach) at -= 1
    for (; at < places.length && places[at]! <= until; at += 1) {
      const x = (places[at]! - place) / reach
      const y = values[at]! - own
      const near = 1 - x * x
      const factor = near * near * masses[at]!
      sum += factor
      sumX += factor * x
      sumXX += factor * x * x
      sumY += factor * y
      sumXY += factor * x * y
    }
    const width = sum * sumXX - sumX * sumX
    const slope = width > 1e-6 ? (sum * sumXY - sumX * sumY) / width : 0
    return { value: own + (sumY - slope * sumX) / sum, slope: slope / reach }
  })

const listLengths = (points: PenSample[]) => {
  const lengths = [0]
  for (let index = 1; index < points.length; index += 1) {
    lengths.push(
      lengths[index - 1]! + distance(points[index - 1]!, points[index]!)
    )
  }
  return lengths
}

// A rest says nothing of how fast the hand moves otherwise.
const listMovingTimes = (points: PenSample[]) => {
  const times = [0]
  for (let index = 1; index < points.length; index += 1) {
    const step = points[index]!.time - points[index - 1]!.time
    times.push(times[index - 1]! + clamp(step, 0, RESTING[0]))
  }
  return times
}

// Units per millisecond on the way to each place.
const listUsualSpeeds = (lengths: number[], times: number[]) =>
  lengths.map((length, index) => {
    const time = times[index]!
    return time > 0 ? length / time : 0
  })

// How fast the hand is at each place, compared with its usual speed. Only what
// follows within the weight counts, so that what is drawn stays as it is.
const compareSpeeds = (
  lengths: number[],
  times: number[],
  usual: number[],
  weight: number
) => {
  const paces = fitNearby(
    lengths,
    times,
    // Late reports of a quick hand need more time to even out.
    (index) => Math.max(weight * 2.5, usual[index]! * STEADY_TIME),
    weight,
    lengths.map(() => 1)
  )
  let to = 0
  return paces.map(({ slope }, index) => {
    while (
      to < lengths.length - 1 &&
      lengths[to + 1]! <= lengths[index]! + weight
    ) {
      to += 1
    }
    return usual[to]! > 0 ? 1 / Math.max(1e-6, slope * usual[to]!) : 1
  })
}

// From 0 for a hand that rests or creeps to 1 for one that leaves in motion.
const measureFlick = (
  points: PenSample[],
  lengths: number[],
  usual: number,
  weight: number,
  isLifted: boolean
) => {
  const times = points.map(({ time }) => time)
  const last = lengths.length - 1
  if (usual <= 0) return 0
  const { time, way } = isLifted ? ENDING.lifted : ENDING.drawing
  const since = times[last]! - Math.max(time, (weight * way) / usual)
  let from = Math.max(0, last - 1)
  while (from > 0 && times[from]! > since) from -= 1
  const speed =
    (lengths[last]! - lengths[from]!) / Math.max(1, times[last]! - times[from]!)
  const rest = times[last]! - times[Math.max(0, last - 1)]!
  return (
    smoothStep(0.3, 0.8, speed / usual) *
    smoothStep(...CREEPING, speed / weight) *
    (1 - smoothStep(...RESTING, rest))
  )
}

// How a brush would press: it sets down, runs thinner where it is fast, and
// ends in a point when it leaves the paper in motion or in a rest when it stops.
const simulate = (points: PenSample[], weight: number, isLifted: boolean) => {
  const lengths = listLengths(points)
  const times = listMovingTimes(points)
  const usual = listUsualSpeeds(lengths, times)
  const speeds = compareSpeeds(lengths, times, usual, weight)
  const flick = measureFlick(points, lengths, usual.at(-1)!, weight, isLifted)
  const total = lengths.at(-1)!
  // Until the pen is lifted, the point stays short and leaves the rest alone.
  const point = isLifted ? 1 + 1.6 * flick : 1
  const taper = Math.min(total * 0.45, weight * point) || 1
  const rest = weight * 0.45
  return points.map((_, index) => {
    const done = lengths[index]!
    const left = total - done
    // Next to the pen there is too little to judge the speed by.
    const known = Math.min(1, 0.3 + (0.7 * left) / weight)
    const slower = 0.25 * known * (1 - speeds[index]!)
    const body = 1 + clamp(slower, FASTEST, SLOWEST)
    const near = done / rest
    const start =
      1 - 0.35 * Math.exp(-2.5 * near) + 0.12 * near * Math.exp(1 - near)
    const off = left / rest
    const stop = 1 + 0.07 * Math.exp(-off * off)
    const ahead = Math.min(1, left / taper)
    const pointed = TIP + (1 - TIP) * ahead * (2 - ahead)
    return body * start * (stop + (pointed - stop) * flick)
  })
}

// What a device tells of the pressure trembles even when the hand does not.
const calmPressures = (points: PenSample[], weight: number, rests: Rest[]) => {
  const lengths = listLengths(points)
  const pressures = points.map(({ pressure }) => pressure)
  const masses = points.map(() => 1)
  // Where it rests, though, the pen can press as a brush that is set down.
  for (const { from, to, pressure } of rests) {
    const middle = (from + to) / 2
    const at = points.findIndex(({ time }) => time >= middle)
    pressures[at] = pressure
    masses[at] = REST_MASS
  }
  const usual = listUsualSpeeds(lengths, listMovingTimes(points))
  return fitNearby(
    lengths,
    pressures,
    // A quick pen tells its pressure at few places.
    (index) => clamp(usual[index]! * CALM_TIME, weight * 0.5, weight),
    weight,
    masses
  ).map(({ value }) => Math.max(0, value))
}

// How wide the stroke is at every place, as a share of its weight.
export const listShares = (
  points: PenSample[],
  source: 'even' | 'pen' | 'simulated',
  weight: number,
  isLifted = true,
  rests: Rest[] = []
): number[] => {
  if (source === 'even' || points.length === 0) return points.map(() => 1)
  return source === 'pen'
    ? calmPressures(points, weight, rests).map(shareOfPressure)
    : simulate(points, weight, isLifted)
}
