// Schematic mesh envelopes for the fallback renderer. Physical scenes scale these to the installed buildables.
export function footprint(id: string): [number, number, number] {
  if (id.includes('Miner')) return [4.1, 3.52, 8.4]
  if (id.includes('Smelter') || id.includes('Foundry')) return [3.55, 3.45, 5.74]
  if (id.includes('Constructor')) return [3.65, 3.04, 3.67]
  if (/Assembler|Manufacturer|Blender|Collider|Converter|Encoder/.test(id)) return [4.54, 4.7, 5.55]
  if (/Pump|Fracking|Refinery|Packager|Generator/.test(id))
    return [3.62, 3.64, id.includes('Refinery') ? 6.95 : 5.24]
  if (/Splitter|Merger/.test(id)) return [2, 2, 1.7]
  return [3.73, 2.95, 2.9]
}
