import { belts, fmt, nameOf, unit } from '../core/catalog'
import { deliveryNetwork, type Depot, type Delivery, type Cargo, type Feed } from '../core/delivery'
import type { Overlay } from './FactoryMap'
import type { Preview } from './site'

export function depot(p: Preview, site: { id: string; feeds?: Feed[] }): Depot {
  return {
    ...p.trade,
    id: site.id,
    feeds: site.feeds ?? [],
    center: { ...p.anchor, z: p.pin.z },
    terminals: p.terminals,
    title: p.title,
  }
}
export function connected(nodes: Depot[]) {
  try {
    return { ...deliveryNetwork(nodes), warning: '' }
  } catch (e) {
    return { ...deliveryNetwork(nodes.map((n) => ({ ...n, feeds: [] }))), warning: (e as Error).message }
  }
}
export function cargoMethod(l: Cargo, f: Feed) {
  if (l.via === 'truck')
    return (
      l.trucks +
      ' truck' +
      (l.trucks === 1 ? '' : 's') +
      ' · ' +
      l.stacks +
      (l.stacks === 1 ? ' stack/trip' : ' stacks/trip')
    )
  if (l.via === 'pipe') return l.lanes + ' Mk.1 pipe' + (l.lanes === 1 ? '' : 's')
  return (
    l.lanes +
    ' Mk.' +
    f.belt +
    ' belt' +
    (l.lanes === 1 ? '' : 's') +
    ' · ' +
    fmt(l.lanes * belts[f.belt - 1]) +
    '/min'
  )
}
export function routeText(l: Cargo) {
  return nameOf(l.item) + ' · ' + fmt(l.rate, 2) + ' ' + unit(l.item)
}

// Lines are transport reservations only. Never sample or reveal terrain
// between these points. The physical route still needs surveying in game.
export function withDeliveries(base: Overlay, routes: Delivery[], hidden: Set<string>): Overlay {
  if (!routes.length) return base
  return (ctx, k, tx, ty, hover) => {
    ctx.save()
    for (const route of routes) {
      if (hidden.has(route.source) || hidden.has(route.target)) continue
      const n = route.lines.length
      for (const [i, l] of route.lines.entries()) {
        const x = l.from.x * k + tx,
          y = l.from.y * k + ty,
          a = l.to.x * k + tx,
          b = l.to.y * k + ty
        const dx = a - x,
          dy = b - y,
          len = Math.hypot(dx, dy)
        if (len < 12) continue
        const spread = (i - (n - 1) / 2) * Math.min(44, len / 5)
        const cx = (x + a) / 2 - (spread * dy) / len,
          cy = (y + b) / 2 + (spread * dx) / len
        const color = l.via === 'truck' ? '#a84b07' : l.via === 'pipe' ? '#1852ae' : '#006e65'
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.quadraticCurveTo(cx, cy, a, b)
        ctx.lineWidth = 4.8
        ctx.strokeStyle = '#f7fafddb'
        ctx.stroke()
        ctx.lineWidth = 2.8
        ctx.strokeStyle = color
        if (l.via === 'truck') ctx.setLineDash([8, 5])
        ctx.stroke()
        ctx.setLineDash([])
        const u = 0.5 * (x + a) - (spread * dy) / len / 2,
          v = 0.5 * (y + b) + (spread * dx) / len / 2
        ctx.save()
        ctx.translate(u, v)
        ctx.rotate(Math.atan2(dy, dx))
        ctx.beginPath()
        ctx.moveTo(7, 0)
        ctx.lineTo(-5, 6)
        ctx.lineTo(-5, -6)
        ctx.closePath()
        ctx.fillStyle = color
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = 'white'
        ctx.stroke()
        ctx.restore()
        if (len > 195 && i === 0) {
          const name = route.lines.every((c) => c.via === l.via)
            ? l.via === 'truck'
              ? 'Truck'
              : l.via === 'pipe'
                ? 'Pipe'
                : 'Belt'
            : 'Mixed'
          const text = name + ' · ' + fmt(l.distance, 0) + ' m'
          ctx.font = '660 12px Inter, sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const width = ctx.measureText(text).width + 18
          ctx.beginPath()
          ctx.roundRect(u - width / 2, v - 32, width, 22, 7)
          ctx.fillStyle = color
          ctx.fill()
          ctx.strokeStyle = 'white'
          ctx.lineWidth = 1
          ctx.stroke()
          ctx.fillStyle = 'white'
          ctx.fillText(text, u, v - 21)
        }
      }
    }
    ctx.restore()
    base(ctx, k, tx, ty, hover)
  }
}
