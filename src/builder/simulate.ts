import { belts, byRecipe, fmt, nameOf, type Amounts } from '../core/catalog.ts'
import {
  findPart,
  INPUT,
  isMachine,
  kitOf,
  labelOf,
  LIFT,
  MERGER,
  OUTPUT,
  ratesOf,
  SPLITTER,
  type Board,
  type Part,
} from './workshop.ts'

export type Issue = { id: string; text: string; bad: boolean }
export type Flow = {
  rate: Record<string, number>
  // What each belt could bring if nothing after it were full.
  offer: Record<string, number>
  mix: Record<string, Amounts>
  // Share of full speed for each machine, 0 to 1.
  use: Record<string, number>
  made: Amounts
  issues: Issue[]
}
const eps = 1e-6
// Divide an amount evenly. Whatever one branch cannot take goes to the others.
export function share(amount: number, limits: number[]) {
  const out = limits.map(() => 0)
  let left = amount,
    open = limits.map((_, i) => i)
  while (left > eps && open.length) {
    const each = left / open.length
    const full = open.filter((i) => limits[i] - out[i] <= each + 1e-12)
    if (!full.length) {
      for (const i of open) out[i] += each
      return out
    }
    for (const i of full) {
      left -= limits[i] - out[i]
      out[i] = limits[i]
    }
    open = open.filter((i) => !full.includes(i))
  }
  return out
}

// Steady state once every belt and machine has filled up. Each belt has an
// offer from upstream and an acceptance from downstream. The smaller one flows.
export function simulate(b: Board): Flow {
  const live = b.belts.filter((l) => l.path)
  const cap = new Map(live.map((l) => [l.id, belts[l.tier - 1]]))
  const offer = new Map(live.map((l) => [l.id, 0])),
    accept = new Map(live.map((l) => [l.id, cap.get(l.id)!])),
    mix = new Map<string, Amounts>(live.map((l) => [l.id, {}]))
  type Node = { p: Part; ins: (string | undefined)[]; outs: (string | undefined)[] }
  const nodes = b.parts.map((p): Node => {
    const kit = kitOf(p.type)
    const at = (port: number, end: 'from' | 'to') =>
      live.find((l) => l[end].part === p.id && l[end].port === port)?.id
    return {
      p,
      ins: kit.in.map((_, i) => at(i, 'to')),
      outs: kit.out.map((_, i) => at(i + kit.in.length, 'from')),
    }
  })
  const jammed = new Map<string, string>()
  const flowOf = (id: string) => Math.min(offer.get(id)!, accept.get(id)!)
  for (let round = 0; round < 600; round++) {
    let change = 0
    const set = (map: Map<string, number>, id: string, value: number) => {
      const next = Math.min(cap.get(id)!, Math.max(0, value))
      const old = map.get(id)!
      // Average late rounds so that loops settle instead of swinging.
      const v = round > 200 ? (old + next) / 2 : next
      change = Math.max(change, Math.abs(v - old))
      map.set(id, v)
    }
    jammed.clear()
    for (const { p, ins, outs } of nodes) {
      const feeds = ins.filter((v) => v !== undefined),
        exits = outs.filter((v) => v !== undefined)
      if (p.type === INPUT) {
        for (const id of exits) {
          set(offer, id, p.rate ?? 0)
          mix.set(id, p.item && p.rate ? { [p.item]: 1 } : {})
        }
      } else if (p.type === OUTPUT) {
        for (const id of feeds) set(accept, id, Infinity)
      } else if (isMachine(p.type)) {
        const { inputs, output } = ratesOf(p)
        const got: Amounts = {}
        const lanes: Record<string, string[]> = {}
        for (const id of feeds) {
          const kinds = Object.keys(mix.get(id)!)
          const wrong = kinds.find((k) => !(k in inputs))
          if (wrong) {
            jammed.set(p.id, wrong)
            continue
          }
          if (kinds.length > 1) continue
          for (const k of kinds) {
            got[k] = (got[k] ?? 0) + offer.get(id)!
            ;(lanes[k] ??= []).push(id)
          }
        }
        const full = output?.[1] ?? 0
        const room = outs[0] ? accept.get(outs[0])! : 0
        const level = (skip?: string) =>
          Math.min(
            1,
            full ? room / full : 0,
            ...Object.entries(inputs).map(([k, need]) => (k === skip ? 1 : (got[k] ?? 0) / need)),
          )
        for (const id of feeds) {
          const kinds = Object.keys(mix.get(id)!)
          if (kinds.some((k) => !(k in inputs))) set(accept, id, 0)
          else if (kinds.length > 1) {
            // Two needed parts on one belt run only in the exact ratio.
            set(accept, id, 0)
            jammed.set(p.id, 'mixed')
          } else if (kinds.length) {
            const k = kinds[0],
              list = lanes[k]
            const limits = list.map((v) => (v === id ? Infinity : offer.get(v)!))
            set(accept, id, share(inputs[k] * level(k), limits)[list.indexOf(id)])
          }
        }
        if (outs[0]) {
          const alone = Math.min(1, ...Object.entries(inputs).map(([k, need]) => (got[k] ?? 0) / need))
          set(offer, outs[0], full * (jammed.has(p.id) ? 0 : alone))
          mix.set(outs[0], output ? { [output[0]]: 1 } : {})
        }
      } else {
        const incoming = feeds.reduce((n, id) => n + offer.get(id)!, 0)
        const total: Amounts = {}
        for (const id of feeds)
          for (const [k, part] of Object.entries(mix.get(id)!))
            total[k] = (total[k] ?? 0) + part * Math.max(flowOf(id), 1e-9)
        const sum = Object.values(total).reduce((a, v) => a + v, 0)
        const blend = Object.fromEntries(Object.entries(total).map(([k, v]) => [k, v / sum]))
        for (const id of exits) {
          const limits = exits.map((v) => (v === id ? Infinity : accept.get(v)!))
          set(offer, id, share(incoming, limits)[exits.indexOf(id)])
          mix.set(id, blend)
        }
        const room = exits.reduce((n, id) => n + accept.get(id)!, 0)
        for (const id of feeds) {
          const limits = feeds.map((v) => (v === id ? Infinity : offer.get(v)!))
          set(accept, id, share(room, limits)[feeds.indexOf(id)])
        }
      }
    }
    if (change < 1e-7 && round > 2) break
  }

  const rate = Object.fromEntries(b.belts.map((l) => [l.id, cap.has(l.id) ? flowOf(l.id) : 0]))
  const use: Record<string, number> = {},
    made: Amounts = {},
    issues: Issue[] = []
  const say = (p: Part | undefined, text: string, bad = true) =>
    issues.push({ id: p?.id ?? '', text, bad })
  for (const l of b.belts)
    if (!l.path) {
      const a = findPart(b, l.from.part)!,
        z = findPart(b, l.to.part)!
      issues.push({
        id: l.id,
        bad: true,
        text: `No room for the belt from ${labelOf(a)} to ${labelOf(z)}. Move or turn something nearby.`,
      })
    }
  for (const { p, ins, outs } of nodes) {
    const name = labelOf(p)
    const got = (list: (string | undefined)[]) => list.reduce((n, id) => n + (id ? rate[id] : 0), 0)
    if (p.type === OUTPUT) {
      const id = ins[0]
      if (!id) say(p, 'Connect a belt to this output.', false)
      else
        for (const [k, part] of Object.entries(mix.get(id)!))
          if (part * rate[id] > eps) made[k] = (made[k] ?? 0) + part * rate[id]
      continue
    }
    if (p.type === INPUT) {
      if (!p.item || !p.rate) say(p, 'Choose what arrives at this input.')
      else if (!outs[0]) say(p, `${name} is not connected.`, false)
      else if (rate[outs[0]] < p.rate - 0.01) {
        const limit = cap.get(outs[0])!
        say(
          p,
          limit < p.rate - 0.01 && rate[outs[0]] > limit - 0.01
            ? `The belt from ${name} carries only ${fmt(limit)} of ${fmt(p.rate)}/min. Use a faster belt.`
            : `${name} backs up: ${fmt(rate[outs[0]])} of ${fmt(p.rate)}/min is used.`,
          limit < p.rate - 0.01 && rate[outs[0]] > limit - 0.01,
        )
      }
      continue
    }
    if (isMachine(p.type)) {
      const { inputs, output } = ratesOf(p)
      if (!output) {
        say(p, `Choose what the ${name} makes.`)
        use[p.id] = 0
        continue
      }
      use[p.id] = outs[0] ? Math.min(1, rate[outs[0]] / output[1]) : 0
      const wrong = jammed.get(p.id)
      if (wrong === 'mixed') say(p, `${name} jams: two different items share one of its belts.`)
      else if (wrong) say(p, `${name} jams: it cannot use ${nameOf(wrong)}.`)
      else if (!outs[0]) say(p, `${name} fills up and stops. Connect its output.`, false)
      if (wrong) continue
      const arriving: Amounts = {}
      for (const id of ins)
        if (id)
          for (const k of Object.keys(mix.get(id)!)) arriving[k] = (arriving[k] ?? 0) + offer.get(id)!
      const absent = Object.keys(inputs).filter((k) => !((arriving[k] ?? 0) > eps))
      if (absent.length) say(p, `${name} needs ${absent.map(nameOf).join(' and ')}.`)
      else if (outs[0] && use[p.id] < 0.999) {
        const scarce = Object.entries(inputs).find(([k, need]) => arriving[k] < need - 0.01)
        if (scarce)
          say(
            p,
            `${name} runs at ${fmt(use[p.id] * 100, 0)}%: it gets ${fmt(arriving[scarce[0]])} of ${fmt(scarce[1])} ${nameOf(scarce[0])}/min.`,
          )
        else {
          const limit = cap.get(outs[0])!
          say(
            p,
            limit < output[1] - 0.01 && rate[outs[0]] > limit - 0.01
              ? `${name} is held back by its belt (${fmt(limit)}/min). Use a faster one.`
              : `${name} runs at ${fmt(use[p.id] * 100, 0)}%: what comes after it is full.`,
            limit < output[1] - 0.01 && rate[outs[0]] > limit - 0.01,
          )
        }
      }
      continue
    }
    const kind = p.type === SPLITTER ? 'splitter' : p.type === MERGER ? 'merger' : 'floor lift'
    if (!ins.some(Boolean)) say(p, `This ${kind} has nothing coming in.`, false)
    else if (!outs.some(Boolean)) say(p, `This ${kind} leads nowhere.`, false)
    else if (p.type !== LIFT && got(ins) > eps && Object.keys(mix.get(outs.find(Boolean)!)!).length > 1)
      say(p, `Different items mix in this ${kind}.`, false)
  }
  return { rate, offer: Object.fromEntries(offer), mix: Object.fromEntries(mix), use, made, issues }
}
export function grade(b: Board, f: Flow) {
  const made = b.goal ? (f.made[b.goal.item] ?? 0) : 0
  const works = !!b.goal && made >= b.goal.rate - 0.01
  const running = Object.values(f.use)
  return {
    made,
    works,
    // Every machine busy at full speed, with nothing jammed or left over.
    smooth:
      works && running.length > 0 && running.every((u) => u > 0.995) && !f.issues.some((i) => i.bad),
  }
}
export const recipeName = (id: string) => byRecipe.get(id)?.name.replace('Alternate: ', '') ?? id
