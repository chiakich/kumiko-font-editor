import type paper from 'paper'

type Paper = Pick<typeof paper, 'Path' | 'PaperScope'>

let runtime: Paper | null = null

export const setPaper = (value: Paper) => {
  runtime = value
}

export const isPaperLoaded = () => runtime !== null

export const getPaper = () => {
  if (!runtime) {
    throw new Error('paper.js is not loaded')
  }
  return runtime
}
