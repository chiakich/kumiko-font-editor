import { describe, expect, it } from 'vitest'
import { distance } from '@/lib/curves/bezier'
import {
  finishHandwriting,
  readHandwriting,
  type HandwritingOptions,
} from '@/lib/writing/handwriting'
import type { InkPlace } from '@/lib/writing/ink'
import type { PenSample } from '@/lib/writing/samples'
import { STEP } from '@/lib/writing/smooth'
import {
  drawOnDevice,
  HANDS,
  type Device,
  type Hand,
} from '@/lib/writing/testHands'

const WEIGHT = 80
const PER_WEIGHT = Math.ceil(WEIGHT / STEP)
const mouse = (interval: number, unitsPerPixel: number): Device => ({
  interval,
  unitsPerPixel,
  isMouse: true,
})
const TABLET: Device = { interval: 5, unitsPerPixel: 1, isMouse: false }
const swell = (share: number) =>
  Math.min(1, 0.15 + share * 12) *
  Math.min(1, (1 - share) * 7) *
  (0.32 + 0.1 * Math.cos(share * 6.3))

const optionsFor = ({ unitsPerPixel }: Device): HandwritingOptions => ({
  weight: { x: WEIGHT, y: WEIGHT },
  shake: Math.min(6, 2.5 * unitsPerPixel),
  isEven: false,
  isFlat: false,
})

const read = (samples: PenSample[], device: Device) =>
  readHandwriting(samples, optionsFor(device)).places

// Of the weight.
const widthsOf = (places: InkPlace[]) =>
  places.map(({ radius }) => (radius * 2) / WEIGHT)

const smoothOver = (values: number[], reach: number) =>
  values.map((_, index) => {
    const near = values.slice(Math.max(0, index - reach), index + reach + 1)
    return near.reduce((sum, value) => sum + value, 0) / near.length
  })

const listChanges = (values: number[]) =>
  values.slice(1).map((value, index) => Math.abs(value - values[index]!))
const sumOf = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0)

// The ups and downs for each weight of the way, beyond the wide swells.
const measureRipple = (places: InkPlace[]) => {
  const widths = widthsOf(places)
  const within = (values: number[]) => values.slice(PER_WEIGHT, -3 * PER_WEIGHT)
  const calm = smoothOver(widths, Math.round(PER_WEIGHT / 2))
  const all = sumOf(listChanges(within(widths)))
  const meant = sumOf(listChanges(within(calm)))
  return ((all - meant) * PER_WEIGHT) / within(widths).length
}

const drawFrames = (samples: PenSample[], device: Device) => {
  const frames: InkPlace[][] = []
  for (let now = 100; now < samples.at(-1)!.time; now += 16) {
    frames.push(
      read(
        samples.filter(({ time }) => time <= now),
        device
      )
    )
  }
  return frames
}

const SIMULATED: Array<[string, Device, Hand]> = [
  ['a slow mouse', mouse(8, 2), { speed: 0.25 }],
  ['a slow mouse, zoomed out', mouse(8, 3), { speed: 0.25 }],
  ['a slow mouse, zoomed in', mouse(8, 0.5), { speed: 0.25 }],
  ['a mouse', mouse(8, 2), {}],
  ['a mouse with few reports', mouse(16, 2), {}],
  ['a quick mouse', mouse(8, 2), { speed: 2.5 }],
]
const PRESSED: Array<[string, Device, Hand]> = [
  ['a tablet', TABLET, { pressureAt: swell }],
  ['a quick tablet', TABLET, { pressureAt: swell, speed: 2.5 }],
  [
    'a tablet with whole pixels',
    mouse(7, 1.5),
    { pressureAt: swell, speed: 0.5 },
  ],
]

describe('the ink of a real hand', () => {
  it.each([...SIMULATED, ...PRESSED])(
    'has no ripples from %s',
    (_, device, hand) => {
      for (const name of ['橫', '撇', '捺']) {
        const places = read(drawOnDevice(HANDS[name]!, device, hand), device)
        expect(measureRipple(places)).toBeLessThan(0.025)
      }
    }
  )

  it.each([...SIMULATED, ...PRESSED])(
    'stays as it is a weight behind %s',
    (_, device, hand) => {
      const frames = drawFrames(
        drawOnDevice(HANDS['撇']!, device, hand),
        device
      )
      const changes = frames.slice(1).flatMap((frame, index) => {
        const before = widthsOf(frames[index]!)
        const after = widthsOf(frame)
        return before
          .slice(0, -PER_WEIGHT - 1)
          .map((width, at) => Math.abs(width - after[at]!))
      })
      expect(Math.max(...changes)).toBeLessThan(0.04)
    }
  )

  it.each([0.1, 0.25])(
    'does not blink at its tip at a speed of %d',
    (speed) => {
      const device = mouse(8, 2)
      const tips = drawFrames(
        drawOnDevice(HANDS['橫']!, device, { speed }),
        device
      )
        .slice(10, -10)
        .map((places) => widthsOf(places).at(-7)!)
      expect(Math.max(...listChanges(tips))).toBeLessThan(0.2)
    }
  )

  it('still shows a press that is as short as the stroke is wide', () => {
    const length = 800
    const press = (share: number) => {
      const off = ((share - 0.5) * length) / WEIGHT
      return 0.1 + (Math.abs(off) < 0.5 ? 0.2 * Math.cos(Math.PI * off) : 0)
    }
    const samples = drawOnDevice(HANDS['橫']!, TABLET, { pressureAt: press })
    const widths = widthsOf(read(samples, TABLET)).slice(
      PER_WEIGHT * 3,
      -PER_WEIGHT * 3
    )
    expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(0.35)
  })

  // Where it is set down, on the way, and before it is lifted.
  it.each([0, 0.5, 1])(
    'shows all of what is pressed at rest, %d of the way',
    (share) => {
      const samples: PenSample[] = []
      const add = (x: number, pressure: number) => {
        const tremble = Math.sin(samples.length) * 0.8
        const time = samples.length * 5
        samples.push({ x: 100 + x, y: 300 + tremble, pressure, time })
      }
      const place = share * 500
      for (let x = 0; x < place; x += 5) add(x, 0.15)
      for (let step = 0; step < 50; step += 1) {
        add(place, 0.15 + 0.45 * Math.min(1, step / 30))
      }
      for (let x = place + 5; x < 500; x += 5) add(x, 0.15)
      for (const weight of [60, 100, 200]) {
        const options = {
          ...optionsFor(TABLET),
          weight: { x: weight, y: weight },
        }
        for (const { places } of [
          readHandwriting(samples, options),
          finishHandwriting(samples, options).ink,
        ]) {
          const widthAt = (x: number) =>
            Math.max(
              ...places
                .filter((other) => Math.abs(other.x - 100 - x) < weight / 10)
                .map(({ radius }) => (radius * 2) / weight)
            )
          expect(widthAt(place)).toBeGreaterThan(1.1)
          expect(widthAt(share === 1 ? 250 : 500)).toBeLessThan(0.8)
        }
      }
    }
  )

  it('ends a short dot wide when the hand brakes', () => {
    const samples: PenSample[] = []
    for (let time = 0; time <= 170; time += 8) {
      const way = 160 * (1 - (1 - time / 170) ** 1.5)
      const [x, y] = [Math.round(way * 0.7), Math.round(way * -0.7)]
      samples.push({ x, y, pressure: 0.5, time })
    }
    const { places } = finishHandwriting(samples, {
      ...optionsFor(mouse(8, 1)),
      weight: { x: 100, y: 80 },
    }).ink
    expect(places.at(-1)!.radius * 2).toBeGreaterThan(38)
  })

  it('keeps a thin quick stroke calm when reports come late', () => {
    const device = mouse(8, 1 / 0.45)
    const roughness = [1, 2, 3, 4, 5, 6].map((seed) => {
      const samples = drawOnDevice(HANDS['撇']!, device, { speed: 3, seed })
      const { places } = readHandwriting(samples, {
        ...optionsFor(device),
        weight: { x: 40, y: 40 },
      })
      const widths = places.map(({ radius }) => radius * 2).slice(20, -40)
      return sumOf(listChanges(widths))
    })
    expect(sumOf(roughness) / roughness.length).toBeLessThan(32)
  })

  it('goes on as before after a rest', () => {
    const device = mouse(8, 2)
    const widths = widthsOf(
      read(drawOnDevice(HANDS['橫']!, device, { restAt: 0.5 }), device)
    )
    const at = (share: number) => widths[Math.round(widths.length * share)]!
    expect(at(0.5)).toBeGreaterThan(at(0.35))
    expect(Math.abs(at(0.7) - at(0.35))).toBeLessThan(0.12)
  })

  it('ends in a longer point only when the pen is lifted', () => {
    const device = mouse(8, 2)
    const samples = drawOnDevice(HANDS['撇']!, device)
    const live = widthsOf(read(samples, device))
    const { places } = finishHandwriting(samples, optionsFor(device)).ink
    const lengths = [0]
    places.slice(1).forEach((place, index) => {
      lengths.push(lengths[index]! + distance(places[index]!, place))
    })
    const done = widthsOf(places)
    const widthBehind = (way: number) =>
      done[lengths.findIndex((length) => length >= lengths.at(-1)! - way)]!
    expect(live.at(-1 - PER_WEIGHT)).toBeGreaterThan(0.85)
    expect(widthBehind(WEIGHT)).toBeLessThan(0.75)
    expect(live.at(-1)).toBeLessThan(0.2)
    expect(done.at(-1)).toBeLessThan(0.2)
  })
})
