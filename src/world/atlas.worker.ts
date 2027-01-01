import { type Atlas, coverage, relief } from './land'

self.onmessage = ({ data }: { data: { atlas: Atlas; fog?: Uint8Array } }) => {
  const { atlas, fog } = data
  const mask = fog ? coverage(atlas, fog) : undefined
  const shaded = relief(atlas)
  self.postMessage(
    { shaded, mask },
    { transfer: mask ? [mask.pixels.buffer, shaded.buffer] : [shaded.buffer] },
  )
}
