import { parseFile } from './parse'

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    let previous = 0
    const world = parseFile(file.name, await file.arrayBuffer(), (progress) => {
      if (progress - previous >= 3) {
        self.postMessage({ progress })
        previous = progress
      }
    })
    self.postMessage({ world })
  } catch {
    self.postMessage({
      error:
        'Could not read this file. Check that it is a complete Satisfactory .sav or .sbp from a supported game version.',
    })
  }
}
