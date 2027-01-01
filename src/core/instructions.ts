import type { Guide, Block } from './guide'
import type { Step } from './plan'
import type { Route } from './routing'
import { floorSheet, sheetClocks, type Sheet, type SheetPart } from './sheet'
import { guideSteps } from './progress'
import { fmt, unit } from './catalog'

// Give every placement to one build step. A connection can own several
// fittings, including both lifts on a crossing. A splitter fed from the
// floor below belongs with the first consumer on this floor.
function stepParts(sheet: Sheet, r: Route, g: Guide, b: Block, t?: Step) {
  const steps = guideSteps(g).filter((a) => a.block.floor === sheet.floor)
  const requested = steps.find((a) => a.block.id === b.id && a.step === t)
  if (!requested) return []
  const parts = new Map(sheet.parts.map((p) => [p.id, p]))
  const owners = new Map<string, string>()
  const machines = new Map<string, string[]>()
  for (const action of steps) {
    const step = action.step
    const ids = step
      ? r.machines
          .filter(
            (m) =>
              m.floor === sheet.floor &&
              m.blockId === action.block.id &&
              m.type === step.machine &&
              m.item === step.item,
          )
          .map((m) => m.id)
      : []
    machines.set(action.id, ids)
    for (const id of ids) owners.set(id, action.id)
  }
  const edges = new Map<string, string[]>()
  const reverse = new Map<string, string[]>()
  for (const l of sheet.lines) {
    if (!edges.has(l.from)) edges.set(l.from, [])
    if (!reverse.has(l.to)) reverse.set(l.to, [])
    edges.get(l.from)!.push(l.to)
    reverse.get(l.to)!.push(l.from)
  }
  function walk(roots: string[], owner: string, inlet = false) {
    const pending = new Set(roots)
    for (const id of pending) {
      for (const next of (inlet ? reverse : edges).get(id) ?? []) {
        const part = parts.get(next)
        if (!part || owners.has(next) || part.kind === 'machine') continue
        const transfer = part.kind === 'pipe' || (part.kind === 'lift' && !part.bridge)
        if (inlet && transfer) continue
        owners.set(next, owner)
        if (!transfer) pending.add(next)
      }
    }
  }
  for (const action of steps) {
    if (!action.step) {
      // External material and transfer-only drawings start at the block ID.
      walk([action.block.id], action.id)
      continue
    }
    const outgoing = g.active.flows.some(
      (l) => l.from === action.block.id && l.item === action.step!.item,
    )
    const connection = outgoing ? steps.find((a) => a.block === action.block && !a.step) : undefined
    walk(machines.get(action.id)!, connection?.id ?? action.id)
  }
  for (const action of steps) walk(machines.get(action.id)!, action.id, true)
  // A lift can supply a local machine and also feed another lift. Include
  // the bypass in the same step as its splitter, up to the next deck.
  for (const [id, owner] of owners) {
    const part = parts.get(id)
    if (part?.kind === 'splitter' || part?.kind === 'merger') walk([id], owner)
  }
  return [...owners].filter(([, owner]) => owner === requested.id).map(([key]) => parts.get(key)!)
}

export function stepDrawing(r: Route, g: Guide, b: Block, t?: Step) {
  const clocks = sheetClocks(r, g)
  const sheet = floorSheet(r, b.floor, clocks)
  const parts = stepParts(sheet, r, g, b, t)
  if (!parts.length) return
  return { sheet, parts, clocks }
}
export type StepDrawing = NonNullable<ReturnType<typeof stepDrawing>>

// Use the same short part numbers as the floor drawing, even when the
// other end is assigned to a different build block.
export function portLabels(sheet: Sheet, p: SheetPart) {
  const keys = new Map(sheet.parts.map((x) => [x.id, x.key]))
  const links = sheet.lines.filter((l) => l.from === p.id || l.to === p.id)
  return links.map((l) => {
    const incoming = l.to === p.id
    const other = incoming ? l.from : l.to
    const neighbor = keys.get(other) ?? (incoming ? 'Input' : 'Output')
    return {
      incoming,
      neighbor,
      item: l.item,
      rate: l.rate,
      target: keys.has(other) ? other : undefined,
      label:
        (incoming ? neighbor + ' → ' + p.key : p.key + ' → ' + neighbor) +
        ' · ' +
        fmt(l.rate, 3) +
        ' ' +
        unit(l.item),
    }
  })
}

export function facing(degrees: number) {
  const yaw = ((degrees % 360) + 360) % 360
  return ['east', 'south', 'west', 'north'][yaw / 90] ?? yaw + '° clockwise from east'
}
