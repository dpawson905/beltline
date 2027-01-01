import { Parts, orange, dark, steel, silver, black, seeded, sides, white } from './geometry'

const copper = 0xc56d3e,
  gold = 0xffba41
function metal(id: string) {
  if (id.match(/Copper|Wire|Cable|Motor/)) return copper
  if (id.match(/Gold|HighSpeed|Limite|Caterium|Sulfur/)) return gold
  if (id.match(/Coal|Powder|Steel|Waste|Plastic|Rubber/)) return 0x464853
  if (id.match(/Uranium|Nuclear|Ficsonium/)) return 0xaac55b
  if (id.match(/Quartz|SAM|Crystal|Dark|Fluctuator/)) return 0xb67eca
  if (id.match(/Bauxite|Fuel/)) return 0xa45639
  if (id.match(/Cement|Stone|Silica/)) return 0xc7bbaa
  if (id.match(/Aluminum/)) return 0xcdd8e5
  return 0x9296a5
}
export function cargoGeometry(id: string, preview = false) {
  const p = new Parts(),
    c = metal(id),
    rand = seeded(1218)
  if (/Ore|Stone|Coal|RawQuartz|SAM_C|Sulfur|Waste|Diamond|Scrap|Silica|Crystal|Powder/.test(id)) {
    const oreCount = preview ? 10 : 4
    for (let i = 0; i < oreCount; i++) {
      const a = i * 2.399,
        dist = 0.292 * Math.sqrt(i / oreCount)
      const r = (0.117 + rand() * 0.066) * (preview ? 1 : 1.18)
      p.rock(
        [c, c, steel, metal(id), c][i % 5],
        [Math.cos(a) * dist, r + 0.311 - dist * 1.24, Math.sin(a) * dist],
        [r, r * (0.82 + rand() * 0.33), r * 0.83],
        [a, i, rand()],
      )
    }
  } else if (/Screw/.test(id)) {
    for (let i = -1; i <= 1; i++) {
      p.barrel(silver, 0, 0.117, i * 0.19, 0.069, 0.487, 'x', 8)
      p.barrel(steel, -0.267, 0.117, i * 0.19, 0.116, 0.099, 'x', 6)
      for (let j = 0; j < 5; j++)
        p.barrel(steel, 0.173 - j * 0.073, 0.117, i * 0.19, 0.079, 0.023, 'x', 8)
    }
  } else if (/Rod|Pipe|Rebar|SteelPlate_C/.test(id)) {
    for (let i = 0; i < 5; i++) {
      const z = (i < 3 ? i - 1 : i - 3.5) * 0.197,
        y = i < 3 ? 0.1 : 0.271
      p.barrel(c, 0, y, z, 0.093, 0.772, 'x', 12)
      if (id.includes('Pipe')) p.barrel(black, 0, y, z, 0.065, 0.774, 'x', 12)
    }
  } else if (/Wire|Cable/.test(id)) {
    p.barrel(dark, 0, 0.201, 0, 0.156, 0.398)
    for (let i = 0; i < 5; i++)
      p.ring(id.includes('Cable') ? black : c, [0, 0.066 + i * 0.067, 0], 0.211, 0.042)
    for (const k of sides) p.barrel(steel, 0, 0.2 + k * 0.189, 0, 0.3, 0.042)
  } else if (/Motor|Rotor|Stator|Oscillator/.test(id)) {
    p.barrel(steel, 0, 0.264, 0, 0.253, 0.501, 'x')
    p.barrel(silver, 0, 0.264, 0, 0.094, 0.788, 'x')
    for (let i = 0; i < 8; i++)
      p.barrel(i === 1 || i === 6 ? c : dark, i * 0.064 - 0.227, 0.264, 0, 0.275, 0.041, 'x')
  } else if (/Ingot/.test(id)) {
    p.box(c, 0, 0.104, 0, 0.544, 0.216, 0.417, 0.04)
    p.box(silver, 0, 0.219, 0, 0.454, 0.022, 0.342, 0.009)
  } else if (/Liquid|Water|Gas|Oil|Fuel|Acid|Alumina|Petroleum|Solution/.test(id)) {
    p.barrel(steel, 0, 0.29, 0, 0.23, 0.576)
    p.barrel(white, 0, 0.29, 0, 0.234, 0.32)
    p.barrel(id.includes('Water') ? 0x219ede : c, 0, 0.264, 0, 0.237, 0.16)
    p.barrel(orange, 0.108, 0.602, 0, 0.06, 0.072)
  } else if (/Cement|Foundation/.test(id)) {
    for (const s of sides) p.box(c, 0, 0.181 + s * 0.087, 0, 0.68, 0.168, 0.437, 0.06)
  } else if (/ModularFrame|SpaceElevator/.test(id)) {
    for (const a of sides)
      for (const b of sides) {
        p.box(silver, 0, 0.28 + a * 0.213, b * 0.22, 0.529, 0.081, 0.081)
        p.box(c, 0.232 * a, 0.28 + b * 0.222, 0, 0.081, 0.081, 0.52)
        p.box(steel, 0.22 * a, 0.28, 0.22 * b, 0.081, 0.519, 0.081)
      }
  } else if (/Plate|Sheet|Plastic|Rubber/.test(id)) {
    const count = id.includes('Reinforced') ? 3 : 2
    for (let i = 0; i < count; i++)
      p.box(i === 1 ? dark : c, 0, 0.059 + i * 0.114, 0, 0.753, 0.107, 0.591, 0.019)
  } else {
    p.box(dark, 0, 0.192, 0, 0.618, 0.353, 0.494, 0.036)
    p.box(c, 0, 0.371, 0, 0.572, 0.057, 0.442, 0.011)
    for (const a of sides) p.box(orange, a * 0.166, 0.2, 0, 0.053, 0.404, 0.52)
  }
  return p.finish()
}
