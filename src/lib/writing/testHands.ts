// Made-up strokes for tests, as a hand would draw them.

import { pointAt, type Curve, type Point } from '@/lib/curves/bezier'
import type { PenSample } from '@/lib/writing/samples'

export const makeRandom = (seed: number) => {
  let state = seed + 1
  return () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
}

export interface Hand {
  // How far it shakes, in units.
  shake?: number
  // Units per millisecond.
  speed?: number
  pressureAt?: (share: number) => number
  seed?: number
}

export const drawByHand = (
  curves: Curve[],
  { shake = 1.5, speed = 1, pressureAt = () => 0.5, seed = 1 }: Hand = {}
): PenSample[] => {
  const random = makeRandom(seed)
  const fine = curves.flatMap((curve) =>
    Array.from({ length: 200 }, (_, step) => pointAt(curve, step / 200))
  )
  const line = [...fine, curves.at(-1)!.at(-1)!]
  const lengths = [0]
  for (let index = 1; index < line.length; index += 1) {
    const [from, to] = [line[index - 1]!, line[index]!]
    lengths.push(lengths[index - 1]! + Math.hypot(to.x - from.x, to.y - from.y))
  }
  const total = lengths.at(-1)!
  const samples: PenSample[] = []
  let at = 0
  // A sample every 8 ms.
  for (let length = 0; length < total; length += speed * 8) {
    while (lengths[at + 1]! < length) at += 1
    const { x, y } = line[at]!
    samples.push({
      x: x + (random() - 0.5) * 2 * shake,
      y: y + (random() - 0.5) * 2 * shake,
      pressure: pressureAt(length / total),
      time: samples.length * 8,
    })
  }
  const end = line.at(-1)!
  const { pressure, time } = samples.at(-1)!
  samples.push({ x: end.x, y: end.y, pressure, time: time + 8 })
  return samples
}

export interface Device {
  // In milliseconds.
  interval: number
  unitsPerPixel: number
  // Whether places come as whole pixels, and times late or two at once.
  isMouse: boolean
}

const PRESSURE_LEVELS = 1024

// As a real hand and a real device do it: faster and slower along the way,
// trembling a little, and told in the steps that the device knows.
export const drawOnDevice = (
  curves: Curve[],
  { interval, unitsPerPixel, isMouse }: Device,
  {
    speed = 1,
    pressureAt,
    seed = 1,
    restAt,
  }: Omit<Hand, 'shake'> & { restAt?: number } = {}
): PenSample[] => {
  const random = makeRandom(seed)
  for (let index = 0; index < 5; index += 1) random()
  const [phase, sway, tremble] = [random() * 6, random() * 6, random() * 6]
  // Every millisecond, so that any device can look at it.
  const fine = drawByHand(curves, { shake: 0, speed: speed / 160 })
  const moments: Point[] = []
  let hasRested = false
  for (let at = 0; at < fine.length - 1; ) {
    moments.push(fine[Math.floor(at)]!)
    const share = at / fine.length
    if (restAt && share > restAt && !hasRested) {
      hasRested = true
      for (let rest = 0; rest < 400; rest += 1) moments.push(moments.at(-1)!)
    }
    const isUnderWay = Math.min(1, 0.3 + share * 8)
    const waves =
      0.25 * Math.sin(share * 14 + phase) + 0.15 * Math.sin(share * 31 + sway)
    at += 20 * isUnderWay * (1 + waves)
  }
  moments.push(fine.at(-1)!)
  const samples: PenSample[] = []
  let late = 0
  for (let now = 0; now < moments.length; now += interval) {
    const { x, y } = moments[now]!
    const shake = 0.4 * unitsPerPixel
    const place = {
      x: x + shake * Math.sin(now * 0.05 + tremble),
      y: y + shake * Math.sin(now * 0.043 + sway),
    }
    const snap = (value: number) =>
      isMouse ? Math.round(value / unitsPerPixel) * unitsPerPixel : value
    const pressed = pressureAt?.(now / moments.length)
    const noise = 1 + 0.04 * (random() + random() + random() - 1.5)
    const chance = random()
    late = Math.max(late, now + (chance < 0.1 ? 16 : chance < 0.25 ? 8 : 0))
    const sample = {
      x: snap(place.x),
      y: snap(place.y),
      pressure:
        pressed === undefined
          ? 0.5
          : Math.round(pressed * noise * PRESSURE_LEVELS) / PRESSURE_LEVELS,
      time: isMouse ? late : now,
    }
    const last = samples.at(-1)
    const hasMoved = !last || last.x !== sample.x || last.y !== sample.y
    if (!isMouse || hasMoved) samples.push(sample)
  }
  const last = samples.at(-1)!
  return [...samples, { ...last, time: Math.max(last.time, moments.length) }]
}

const at = (x: number, y: number): Point => ({ x, y })

export const HANDS: Record<string, Curve[]> = {
  橫: [[at(100, 380), at(400, 395), at(600, 400), at(900, 410)]],
  撇: [[at(600, 800), at(580, 500), at(450, 250), at(150, 50)]],
  捺: [[at(300, 600), at(400, 350), at(600, 150), at(900, 60)]],
  點: [[at(400, 700), at(430, 680), at(470, 640), at(490, 600)]],
  豎鉤: [
    [at(500, 800), at(500, 100)],
    [at(500, 100), at(400, 160)],
  ],
  橫折鉤: [
    [at(200, 700), at(750, 720)],
    [at(750, 720), at(740, 400), at(730, 200), at(700, 80)],
    [at(700, 80), at(600, 130)],
  ],
  臥鉤: [
    [at(200, 300), at(280, 40), at(600, 20), at(720, 100)],
    [at(720, 100), at(700, 220)],
  ],
  loop: [
    [at(300, 200), at(900, 500), at(700, 900), at(500, 700)],
    [at(500, 700), at(300, 500), at(700, 300), at(850, 150)],
  ],
  zigzag: [
    [at(200, 700), at(700, 650)],
    [at(700, 650), at(250, 450)],
    [at(250, 450), at(750, 380)],
    [at(750, 380), at(300, 150)],
  ],
  back: [
    [at(200, 400), at(700, 400)],
    [at(700, 400), at(350, 405)],
  ],
}
