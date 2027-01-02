import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PanZoom, type Pan } from '../components/PanZoom'
import type { VentReport } from './exhaust'
import { type World, type Place, nameOfPlace, productOf } from './data'
import { fmt, inputId, items, machines, nameOf } from '../core/catalog'
import { useArt, localUrl } from '../core/art'
import { useDark } from '../core/appearance'
import fallback from '../core/thumbnails.json'
import { bounds, hit } from './spatial'
import {
  type XY,
  type ResourceNode,
  type Basemap,
  pointer,
  nodeTitle,
  purity,
  gridPitch,
  scaleBar,
} from './land'
import { deckOutlines } from './decks'
import { paintLandmarks } from './realistic'
import { findStacks, onlyFloor, stateOf, type Stack } from './floors'
import { FloorBar, FloorPlans } from './FloorBar'
import { type Terrain, paintTerrain, paintGrid, useTiles } from './atlas'

export type Cursor = ReturnType<typeof pointer>
export type MapTool = 'inspect' | 'measure' | 'walk' | 'site' | 'area' | 'draw' | 'go' | 'plan'
export type Overlay = (
  c: CanvasRenderingContext2D,
  k: number,
  x: number,
  y: number,
  hover?: Cursor,
) => void
export type MapDetail = 'products' | 'findings' | 'efficiency' | 'exhaust' | 'plain'
export type MapOptions = {
  vents: VentReport
  fitSite?: boolean
  detail: MapDetail
  findings: Map<string, 'possible' | 'observed'>
  frame: ReturnType<typeof bounds>
  marker?: XY
  background: Basemap
  terrain: Terrain
  grid: boolean
  restricted: boolean
  nodes: ResourceNode[]
  tool: MapTool
  measure: Cursor[]
  onPosition: (at: Cursor, n?: ResourceNode) => void
  overlay?: Overlay
  // Only the drawing, without coordinates and floors.
  bare?: boolean
}
const colors: Record<string, string> = {
  Desc_Coal_C: '#182438',
  Desc_OreIron_C: '#9e6660',
  Desc_OreCopper_C: '#ed842d',
  Desc_Sulfur_C: '#f9e525',
  Desc_Water_C: '#44a5d5',
  Desc_Stone_C: '#cec4a4',
  Desc_SAM_C: '#a648ff',
  Desc_OreBauxite_C: '#bf5940',
  Desc_OreUranium_C: '#53db69',
  Desc_RawQuartz_C: '#fa82c1',
  Desc_OreGold_C: '#c78d44',
  Desc_LiquidOil_C: '#462d50',
}
const rated = (p: Place) => p.kind === 'machine' || (p.kind === 'power' && p.efficiency !== undefined)
function nearestPath(world: World, x: number, y: number, reach: number) {
  let best = reach,
    id: string | undefined
  for (const p of world.paths) {
    if (p.kind === 'rail') continue
    for (let i = 1; i < p.points.length; i++) {
      const [ax, ay] = p.points[i - 1],
        [bx, by] = p.points[i]
      const dx = bx - ax,
        dy = by - ay
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
      const d = Math.hypot(ax + t * dx - x, ay + t * dy - y)
      if (d < best) {
        best = d
        id = p.id
      }
    }
  }
  return id
}
function drawNodes(
  ctx: CanvasRenderingContext2D,
  nodes: ResourceNode[],
  sx: (n: number) => number,
  sy: (n: number) => number,
  w: number,
  h: number,
  k: number,
  hover?: ResourceNode,
) {
  for (const p of nodes) {
    const x = sx(p.x),
      y = sy(p.y)
    if (x < -24 || y < -24 || x >= w + 24 || y >= h + 24) continue
    const r = (p === hover ? 3 : 0) + Math.min(10, Math.max(k * 9, 3.6))
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = colors[p.item ?? ''] ?? '#90a0b4'
    ctx.fill()
    ctx.lineWidth = r < 6 ? 1.3 : 2
    ctx.strokeStyle = '#172234'
    ctx.stroke()
    if (r > 6) {
      ctx.beginPath()
      ctx.arc(x, y, r - 1.4, 0, Math.PI * 2)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1.25
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(x, y, p.purity === 2 ? 3 : p.purity === 1 ? 1.75 : 0.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}
function measureLine(
  ctx: CanvasRenderingContext2D,
  points: Cursor[],
  hover: Cursor | undefined,
  sx: (n: number) => number,
  sy: (n: number) => number,
) {
  const [a, b = hover] = points
  if (!a) return
  const dot = (p: XY) => {
    ctx.fillStyle = '#ff8200'
    ctx.beginPath()
    ctx.arc(sx(p.x), sy(p.y), 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#fff'
    ctx.stroke()
  }
  if (b) {
    ctx.beginPath()
    ctx.moveTo(sx(a.x), sy(a.y))
    ctx.lineTo(sx(b.x), sy(b.y))
    ctx.lineWidth = 5
    ctx.strokeStyle = '#253142'
    ctx.stroke()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = '#ffa443'
    ctx.setLineDash([8, 4])
    ctx.stroke()
    ctx.setLineDash([])
    dot(b)
    const m = Math.hypot(a.x - b.x, a.y - b.y)
    const text =
      fmt(m, 1) +
      ' m · ' +
      fmt(m / 8, 1) +
      ' foundations' +
      (a.z != null && b.z != null ? ' · ΔZ ' + fmt(b.z - a.z, 1) + ' m' : '')
    ctx.font = '600 13px Inter, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const w = ctx.measureText(text).width + 18,
      x = (sx(a.x) + sx(b.x)) / 2,
      y = (sy(a.y) + sy(b.y)) / 2 - 24
    ctx.beginPath()
    ctx.roundRect(x - w / 2, y - 15, w, 30, 8)
    ctx.fillStyle = '#172234'
    ctx.fill()
    ctx.fillStyle = 'white'
    ctx.fillText(text, x, y)
  }
  dot(a)
}

type Props = MapOptions & {
  world: World
  onPick: (id: string | null) => void
  // Also lets a click land on a belt or pipe.
  onPath?: (id: string) => void
  selected: string | null
  traced: Set<string> | null
}
const FILLS = { works: '#35c086', slow: '#edb347', held: '#d25a49', unknown: '#909eac' }
type Details = Props & {
  pan: Pan
  extent: ReturnType<typeof bounds>
  factor: number
  // Parts that lie under a higher floor.
  faint?: Set<string>
}

function pictureId(p: Place) {
  const product = productOf(p)
  if (product && Object.hasOwn(items, product)) return product
  return Object.hasOwn(machines, p.type) ? p.type : undefined
}

function useBuildingIcons(world: World, enabled: boolean) {
  const keys = useMemo(
    () => (enabled ? [...new Set(world.places.map(pictureId).filter((id): id is string => !!id))] : []),
    [world, enabled],
  )
  return useMapIcons(keys)
}
export function useMapIcons(keys: string[]) {
  const art = useArt()
  const [ready, set] = useState(new Map<string, HTMLImageElement>())
  useEffect(() => {
    let live = true,
      frame = 0
    const images = new Map<string, HTMLImageElement>()
    for (const id of keys) {
      const key = inputId(id)
      const img = new Image()
      img.onload = () => {
        if (!live) return
        images.set(id, img)
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0
            set(new Map(images))
          })
      }
      img.src = art?.icons.includes(key)
        ? localUrl(key + '.png', art)
        : import.meta.env.BASE_URL +
          'models/' +
          ((fallback as Record<string, string>)[id] ?? id) +
          '.webp'
    }
    if (!keys.length) set(images)
    return () => {
      live = false
      cancelAnimationFrame(frame)
    }
  }, [keys, art])
  return ready
}
// Sizes a canvas to its box and returns a clean context that draws in CSS pixels.
function prepare(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  const { clientWidth: w, clientHeight: h } = canvas
  if (!ctx || !w || !h) return
  const dpr = Math.min(window.devicePixelRatio, 2)
  const pixels = Math.round(w * dpr),
    rows = Math.round(h * dpr)
  if (canvas.width !== pixels || canvas.height !== rows) {
    canvas.width = pixels
    canvas.height = rows
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return { ctx, w, h, dpr }
}
function BlueprintCanvas({
  pan,
  world,
  detail,
  vents,
  findings,
  extent: e,
  factor,
  marker,
  selected,
  traced,
  onPick,
  onPath,
  terrain,
  background,
  grid,
  restricted,
  nodes,
  tool,
  measure,
  onPosition,
  overlay,
  bare,
  faint,
}: Details) {
  const ref = useRef<HTMLCanvasElement>(null),
    ground = useRef<HTMLCanvasElement>(null)
  const dark = useDark() && background === 'plain'
  const [hover, setHover] = useState<Place | null>(null)
  const [node, setNode] = useState<ResourceNode>()
  const [at, locate] = useState<Cursor>()
  const { store, revision } = useTiles()
  const decks = useMemo(() => deckOutlines(world), [world])
  const [cursor, setCursor] = useState([0, 0])
  useLayoutEffect(() => {
    locate(undefined)
    setNode(undefined)
    setHover(null)
  }, [restricted, background, nodes, world, pan])
  const k = factor * pan.scale
  const icons = useBuildingIcons(world, (detail === 'products' || detail === 'efficiency') && k > 1.2)
  const left = e.x - e.width / 2,
    top = e.y - e.depth / 2
  const tx = pan.x - left * k,
    ty = pan.y - top * k
  const find = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect()
    const x = ev.clientX - rect.left,
      y = ev.clientY - rect.top
    setCursor([x > rect.width - 175 ? x - 163 : x + 14, y < 80 ? y + 14 : y - 75])
    const spot = pointer((x - tx) / k, (y - ty) / k, terrain.atlas, world.fog, restricted)
    let near: ResourceNode | undefined,
      closest = 13 / k
    for (const n of nodes) {
      const distance = Math.hypot(n.x - spot.x, n.y - spot.y)
      if (distance < closest) {
        closest = distance
        near = n
      }
    }
    locate(spot)
    setNode(near)
    const place = world.places.findLast((p) => hit(p, spot.x, spot.y, 3 / k)) ?? null
    return { spot, near, place }
  }
  // The land has its own layer, so arriving tiles do not redraw the whole factory.
  useLayoutEffect(() => {
    const to = prepare(ground.current!)
    if (!to) return
    const { ctx, w, h, dpr } = to
    paintTerrain(ctx, terrain, store, background, restricted, k, tx, ty, w, h, dpr)
    if (grid)
      paintGrid(ctx, k, tx, ty, w, h, background !== 'plain' || dark, background === 'real' ? 0.4 : 1)
  }, [pan, tx, ty, k, terrain, store, revision, background, restricted, grid, dark])
  useLayoutEffect(() => {
    const to = prepare(ref.current!)
    if (!to) return
    const { ctx, w, h } = to
    const visible = (x: number, y: number, r: number) =>
      x + r >= 0 && y + r >= 0 && x - r < w && y - r < h
    const sx = (x: number) => x * k + tx,
      sy = (y: number) => y * k + ty
    const real = background === 'real'
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.fillStyle = real ? '#444b58' : '#a4aebfbb'
    // Close the gaps on the realistic map so roads and floors read as one surface.
    const slab = real ? 8 * k + 0.6 : 7.7 * k
    // One outline for every deck, so tens of thousands of foundations stay quick.
    ctx.beginPath()
    for (const { x, y, cos, sin } of decks) {
      const a = sx(x),
        b = sy(y)
      if (!visible(a, b, 6 * k)) continue
      const u = (slab / 2) * cos,
        v = (slab / 2) * sin
      ctx.moveTo(a - u + v, b - v - u)
      ctx.lineTo(a + u + v, b + v - u)
      ctx.lineTo(a + u - v, b + v + u)
      // Filling closes each outline. Closing them here too takes far longer than drawing.
      ctx.lineTo(a - u - v, b - v + u)
    }
    ctx.fill()
    for (const kind of ['rail', 'belt', 'pipe'] as const) {
      const path = new Path2D(),
        under = new Path2D(),
        highlights = new Path2D()
      for (const l of world.paths) {
        if (l.kind !== kind || !l.points.length) continue
        const [start, ...points] = l.points
        const draw = traced?.has(l.id) ? highlights : faint?.has(l.id) ? under : path
        draw.moveTo(sx(start[0]), sy(start[1]))
        for (const [x, y] of points) draw.lineTo(sx(x), sy(y))
      }
      const rail = kind === 'rail'
      const width = rail ? Math.max(3, 2.85 * k) : Math.max(real ? 0.5 : 1.25, Math.min(12, k * 1.26))
      ctx.globalAlpha = traced?.size ? 0.23 : 1
      ctx.lineWidth = width
      ctx.strokeStyle = real
        ? { rail: '#1f2733', belt: '#dfe5ee', pipe: '#7cc4ea' }[kind]
        : rail
          ? dark
            ? '#a3b2c7'
            : '#243143'
          : kind === 'belt'
            ? dark
              ? '#8999ae'
              : '#697587'
            : dark
              ? '#67bfe7'
              : '#347fa3'
      ctx.stroke(path)
      if (faint?.size) {
        ctx.globalAlpha *= 0.25
        ctx.stroke(under)
        ctx.globalAlpha *= 4
      }
      if (rail && k > 0.77) {
        ctx.lineWidth = width * 0.49
        ctx.strokeStyle = dark ? '#263345' : '#ced6e2'
        ctx.stroke(path)
        ctx.strokeStyle = dark ? '#a3b2c7' : '#263345'
        ctx.lineWidth = width * 1.3
        ctx.lineCap = 'butt'
        ctx.setLineDash([0.44 * k, 2.26 * k])
        ctx.stroke(path)
        ctx.setLineDash([])
        ctx.lineCap = 'round'
      }
      ctx.globalAlpha = 1
      ctx.lineWidth = width * 1.05
      ctx.strokeStyle = dark ? '#ffa05d' : '#a14206'
      ctx.stroke(highlights)
    }
    if (world.wires?.length) {
      const thin = Math.max(0.95, Math.min(3, k * 0.24))
      for (const lit of traced?.size ? [false, true] : [false]) {
        ctx.beginPath()
        for (const { id, from, to } of world.wires) {
          if (lit !== !!traced?.has(id)) continue
          ctx.moveTo(sx(from.at[0]), sy(from.at[1]))
          ctx.lineTo(sx(to.at[0]), sy(to.at[1]))
        }
        ctx.globalAlpha = traced?.size && !lit ? 0.35 : 1
        ctx.strokeStyle = lit
          ? dark
            ? '#ffa05d'
            : '#a14206'
          : background === 'plain' && !dark
            ? '#915600cc'
            : '#ffd769'
        ctx.lineWidth = lit ? thin + 2.5 : thin
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }
    const showNames = k >= 1 || world.places.length < 40
    const footprints: [number, number, number, number][] = []
    const far = new Map<string, { fill: string; alpha: number; path: Path2D }>()
    for (const p of world.places) {
      const x = sx(p.at[0]),
        y = sy(p.at[1])
      const a = Math.max(2.7, k * p.size[0]),
        b = Math.max(2.7, k * p.size[1])
      if (!visible(x, y, a + b)) continue
      if (showNames) {
        const cos = Math.abs(Math.cos(p.yaw)),
          sin = Math.abs(Math.sin(p.yaw))
        footprints.push([x, y, (a * cos + b * sin) / 2, (a * sin + b * cos) / 2])
      }
      const hoverOrActive = selected === p.id || hover === p
      const under = !hoverOrActive && !traced?.has(p.id) && !!faint?.has(p.id)
      let alpha = traced?.size && !traced.has(p.id) ? 0.38 : under ? 0.3 : 1
      let fill =
        p.kind === 'machine'
          ? p.paused
            ? '#fd7862'
            : '#ffa136'
          : p.kind === 'station'
            ? '#526078'
            : p.kind === 'power'
              ? '#efd05b'
              : '#788599'
      if (detail === 'efficiency' && rated(p)) {
        fill = FILLS[stateOf(p)]
      }
      if (detail === 'exhaust') {
        const checked = vents.get(p.id)
        if (!checked) alpha = 0.36
        fill = checked ? (checked.blocked ? '#f9856f' : '#73d1ae') : '#8490a0'
      }
      if (detail === 'findings' && p.kind === 'machine')
        fill = findings.has(p.id)
          ? findings.get(p.id) === 'observed'
            ? '#e9634b'
            : '#fabe4f'
          : '#a2aebe'
      if (hoverOrActive) fill = '#ffc57d'
      else if (k < 0.8) {
        // From far away, buildings of one color share one outline.
        const key = fill + alpha
        let group = far.get(key)
        if (!group) far.set(key, (group = { fill, alpha, path: new Path2D() }))
        const cos = Math.cos(p.yaw) / 2,
          sin = Math.sin(p.yaw) / 2
        const ux = a * cos,
          uy = a * sin,
          vx = -b * sin,
          vy = b * cos
        group.path.moveTo(x - ux - vx, y - uy - vy)
        group.path.lineTo(x + ux - vx, y + uy - vy)
        group.path.lineTo(x + ux + vx, y + uy + vy)
        group.path.lineTo(x - ux + vx, y - uy + vy)
        group.path.lineTo(x - ux - vx, y - uy - vy)
        continue
      }
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(p.yaw)
      ctx.globalAlpha = alpha
      ctx.lineWidth = hoverOrActive ? 3.5 : Math.min(1.98, k * 0.72)
      ctx.strokeStyle = '#182334'
      ctx.fillStyle = fill
      ctx.fillRect(-a / 2, -b / 2, a, b)
      if (a > 3) ctx.strokeRect(-a / 2, -b / 2, a, b)
      ctx.rotate(-p.yaw)
      if (Math.min(a, b) > 21 && !under) {
        const side = Math.min(52, Math.min(a, b) * 0.89)
        const key = pictureId(p)
        const img = key && icons.get(key)
        if (detail === 'products' && img) {
          ctx.fillStyle = '#ffffffec'
          ctx.beginPath()
          ctx.roundRect(-side / 2, -side / 2, side, side, side * 0.21)
          ctx.fill()
          ctx.drawImage(img, -side * 0.46, -side * 0.46, side * 0.92, side * 0.92)
        }
        // Close up, the part in the middle and its state along the edge.
        const plate = detail === 'efficiency' && rated(p) && !!img && Math.min(a, b) > (bare ? 26 : 38)
        if (plate) {
          ctx.rotate(p.yaw)
          ctx.fillStyle = dark ? '#2b2b2e' : '#fbf8f2'
          ctx.fillRect(-a / 2, -b / 2, a, b)
          ctx.strokeStyle = fill
          ctx.lineWidth = 4
          ctx.strokeRect(-a / 2 + 2, -b / 2 + 2, a - 4, b - 4)
          ctx.rotate(-p.yaw)
          const half = (Math.abs(Math.sin(p.yaw)) * a + Math.abs(Math.cos(p.yaw)) * b) / 2
          const pic = Math.min(64, half * 1.1)
          ctx.drawImage(img, -pic / 2, -pic / 2 - 5, pic, pic)
          const text = p.paused
            ? 'Paused'
            : p.efficiency === undefined
              ? '?'
              : Math.round(p.efficiency) + '%'
          ctx.font = '700 13px Inter, sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const wide = ctx.measureText(text).width + 14
          // Close neighbors would cover a label on the edge.
          const low = bare ? half - 10 : half
          ctx.fillStyle = fill
          ctx.beginPath()
          ctx.roundRect(-wide / 2, low - 12, wide, 22, 4)
          ctx.fill()
          ctx.fillStyle = '#10151d'
          ctx.fillText(text, 0, low - 0.5)
        } else if (
          (detail === 'efficiency' && rated(p)) ||
          (detail === 'findings' && findings.has(p.id))
        ) {
          const badge =
            detail === 'efficiency'
              ? p.paused
                ? 'Ⅱ'
                : p.efficiency === undefined
                  ? '?'
                  : Math.round(p.efficiency) + '%'
              : findings.get(p.id) === 'observed'
                ? '!'
                : '?'
          ctx.fillStyle = '#142334'
          ctx.font = '730 ' + Math.min(16, side * 0.4) + 'px Inter, sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(badge, 0, 1, side)
        }
      }
      ctx.restore()
    }
    ctx.lineWidth = Math.min(1.98, k * 0.72)
    ctx.strokeStyle = '#182334'
    for (const { fill, alpha, path } of far.values()) {
      ctx.globalAlpha = alpha
      ctx.fillStyle = fill
      ctx.fill(path)
      if (k > 0.3) ctx.stroke(path)
    }
    ctx.globalAlpha = 1
    for (const p of far.size ? world.places : []) {
      if (selected !== p.id && hover !== p) continue
      const a = Math.max(6, k * p.size[0]),
        b = Math.max(6, k * p.size[1])
      ctx.save()
      ctx.translate(sx(p.at[0]), sy(p.at[1]))
      ctx.rotate(p.yaw)
      ctx.fillStyle = '#ffc57d'
      ctx.lineWidth = 3.5
      ctx.fillRect(-a / 2, -b / 2, a, b)
      ctx.strokeRect(-a / 2, -b / 2, a, b)
      ctx.restore()
    }
    if (detail === 'exhaust')
      for (const p of world.places) {
        const group = vents.get(p.id)
        if (!group) continue
        for (const at of group.locations) {
          const x = sx(at[0]),
            y = sy(at[1]),
            risk = group.blocked?.at === at
          if (!visible(x, y, 12)) continue
          const r = risk ? 7 : k >= 1 ? 4 : 2
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fillStyle = risk ? '#fff' : '#0b7960'
          ctx.fill()
          ctx.lineWidth = risk ? 3 : 1.15
          ctx.strokeStyle = risk ? '#b9270d' : '#fff'
          ctx.stroke()
          if (risk) {
            ctx.fillStyle = '#a9250a'
            ctx.font = '780 12px Inter, sans-serif'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText('!', x, y + 0.3)
          }
        }
      }
    if (showNames) {
      const used: [number, number][] = []
      ctx.font = '620 14px Inter, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const p of world.places) {
        if (!p.label || p.kind !== 'station') continue
        const stationX = sx(p.at[0]),
          stationY = sy(p.at[1])
        if (!visible(stationX, stationY, 15)) continue
        const text = p.label.slice(0, 27),
          width = 35 + Math.min(130, ctx.measureText(text).width)
        const margin = width / 2 + 5
        const x = Math.max(margin, Math.min(w - margin, stationX))
        const half =
          ((Math.abs(Math.sin(p.yaw)) * p.size[0] + Math.abs(Math.cos(p.yaw)) * p.size[1]) * k) / 2
        const gap = half + 24
        const room = (cy: number) =>
          cy >= 19 &&
          cy <= h - 19 &&
          !used.some(([u, v]) => Math.abs(u - x) < 165 && Math.abs(v - cy) < 38)
        // Prefer the space above the station. Keep nearby equipment visible
        // and fall back to the station itself in a crowded section of rail.
        const y =
          [stationY - gap, stationY + gap].find(
            (cy) =>
              room(cy) &&
              !footprints.some(
                ([u, v, rx, ry]) => Math.abs(u - x) < rx + margin && Math.abs(v - cy) < ry + 20,
              ),
          ) ?? (room(stationY) ? stationY : undefined)
        if (y === undefined) continue
        used.push([x, y])
        ctx.save()
        ctx.translate(x, y)
        ctx.shadowColor = '#151c3033'
        ctx.shadowBlur = 6
        ctx.shadowOffsetY = 3
        ctx.fillStyle = '#fff'
        ctx.beginPath()
        ctx.roundRect(-width / 2, -16, width, 32, 10)
        ctx.fill()
        ctx.shadowBlur = 0
        ctx.shadowColor = 'transparent'
        ctx.fillStyle = '#1e222b'
        ctx.fillText(text, 8, 0, 132)
        ctx.beginPath()
        ctx.arc(-width / 2 + 14, -2, 5.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.moveTo(-width / 2 + 9, -1)
        ctx.lineTo(-width / 2 + 14, 8)
        ctx.lineTo(-width / 2 + 19, -1)
        ctx.fill()
        ctx.fillStyle = '#fff'
        ctx.beginPath()
        ctx.arc(-width / 2 + 14, -2, 1.9, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    }
    drawNodes(ctx, nodes, sx, sy, w, h, k, node)
    if (background !== 'plain' && world.landmarks) paintLandmarks(ctx, world.landmarks, sx, sy, w, h, k)
    overlay?.(ctx, k, tx, ty, at)
    if (marker) {
      const x = sx(marker.x),
        y = sy(marker.y)
      ctx.beginPath()
      ctx.arc(x, y, 15, 0, Math.PI * 2)
      for (const d of [-1, 1]) {
        ctx.moveTo(x + d * 11, y)
        ctx.lineTo(x + d * 23, y)
        ctx.moveTo(x, y + d * 11)
        ctx.lineTo(x, y + d * 23)
      }
      ctx.lineWidth = 5
      ctx.strokeStyle = '#163143'
      ctx.stroke()
      ctx.lineWidth = 2.6
      ctx.strokeStyle = '#fff'
      ctx.stroke()
    }
    if (tool === 'measure') measureLine(ctx, measure, at, sx, sy)
  }, [
    pan,
    world,
    decks,
    tx,
    ty,
    k,
    detail,
    dark,
    icons,
    vents,
    findings,
    selected,
    hover,
    traced,
    background,
    nodes,
    node,
    measure,
    tool,
    overlay,
    marker,
    faint,
    tool === 'measure' || tool === 'site' || tool === 'area' || tool === 'draw' || tool === 'plan'
      ? at
      : null,
  ])
  const id = hover && productOf(hover)
  const interval = gridPitch(k)
  const label = at
    ? 'X ' +
      fmt(at.x, 1) +
      '   Y ' +
      fmt(at.y, 1) +
      (at.z !== undefined && background !== 'plain'
        ? '   Z ≈ ' + fmt(at.z, 1)
        : !at.known
          ? '   Unexplored'
          : '') +
      ' m'
    : ''
  const bar = scaleBar(k)
  return (
    <>
      <canvas ref={ground} className="world-ground" aria-hidden="true" />
      <canvas
        ref={ref}
        className="world-canvas"
        data-basemap={background}
        data-detail={detail}
        data-vents={vents.size}
        data-icons={icons.size}
        data-focus={marker ? marker.x + ',' + marker.y : undefined}
        data-fog={String(restricted)}
        data-nodes={nodes.length}
        style={{ cursor: tool !== 'inspect' ? 'crosshair' : hover || node ? 'pointer' : 'inherit' }}
        onMouseLeave={() => {
          setHover(null)
          locate(undefined)
          setNode(undefined)
        }}
        onMouseMove={(e) => {
          if (e.buttons) {
            setHover(null)
            setNode(undefined)
            locate(undefined)
          } else setHover(find(e).place)
        }}
        onClick={(ev) => {
          const { spot, near, place } = find(ev)
          if (tool === 'inspect' && detail === 'exhaust') {
            const outlet = world.places.find((p) =>
              vents.get(p.id)?.locations.some(([x, y]) => Math.hypot(x - spot.x, y - spot.y) * k <= 8),
            )
            onPick(outlet?.id ?? place?.id ?? null)
          } else if (onPath && !place) {
            const id = nearestPath(world, spot.x, spot.y, Math.max(1, 7 / k))
            if (id) onPath(id)
          } else if (tool === 'inspect' && (!near || place)) onPick(place?.id ?? null)
          else onPosition(spot, near)
        }}
        aria-label="World map. Select a building to inspect it."
      />
      {background === 'real' && terrain.detail && (
        <a className="map-credit" href={terrain.detail.credit.url} target="_blank" rel="noreferrer">
          {terrain.detail.credit.text}
        </a>
      )}
      {!bare && (
        <div className="map-readout">
          <span style={{ width: bar * k }}>
            {bar >= 1000 ? fmt(bar / 1000, 2) + ' km' : fmt(bar, 2) + ' m'}
          </span>
          {grid && <b>{interval} m grid</b>}
          {label ? (
            <b>{label}</b>
          ) : (
            marker && (
              <b>
                X {fmt(marker.x)} · Y {fmt(marker.y)} m
              </b>
            )
          )}
        </div>
      )}
      {node && !hover && tool === 'inspect' && (
        <div className="map-tip surface" style={{ left: cursor[0], top: cursor[1] }}>
          <strong>{nodeTitle(node)}</strong>
          <small>
            {purity(node.purity)} · Z {fmt(node.z, 1)} m
          </small>
        </div>
      )}
      {hover && tool === 'inspect' && (
        <div className="map-tip surface" style={{ left: cursor[0], top: cursor[1] }}>
          <strong>{nameOfPlace(hover)}</strong>
          {id && <small>{nameOf(id)}</small>}
          {hover.efficiency !== undefined && <small>{fmt(hover.efficiency, 1)}% productivity</small>}
          {detail === 'exhaust' && vents.has(hover.id) && (
            <small>
              {vents.get(hover.id)?.blocked ? 'Check overhead' : 'No foundation above outlet'}
            </small>
          )}
          {detail === 'findings' && findings.has(hover.id) && (
            <small>{findings.get(hover.id) === 'observed' ? 'Observed limit' : 'Possible issue'}</small>
          )}
          {hover.kind === 'machine' && (
            <small>{hover.paused ? 'On standby' : hover.clock.toFixed(1) + '% clock'}</small>
          )}
        </div>
      )}
    </>
  )
}
export function FactoryMap(props: Props) {
  const extent = props.frame
  const { bare, tool } = props
  const offered = !bare && tool === 'inspect'
  const stacks = useMemo(() => (offered ? findStacks(props.world) : []), [offered, props.world])
  const [floor, choose] = useState<{ key: string; index: number }>()
  const [spread, lay] = useState<string>()
  const single = floor && stacks.find((s) => s.key === floor.key)
  const wide = stacks.find((s) => s.key === spread)
  const world = useMemo(
    () => (single && floor ? onlyFloor(props.world, single, floor.index) : props.world),
    [props.world, single, floor],
  )
  // Higher floors are drawn last, so they lie on top and a click finds them first.
  const sorted = useMemo(
    () =>
      stacks.length ? { ...world, places: world.places.toSorted((a, b) => a.at[2] - b.at[2]) } : world,
    [world, stacks],
  )
  const faint = useMemo(
    () => new Set(stacks.filter((s) => s !== single).flatMap((s) => [...s.covered])),
    [stacks, single],
  )
  const factor = 830 / Math.max(extent.width, extent.depth * 1.36)
  const { atlas, bare: empty, detail } = props.terrain
  const [left, top, right, bottom] = atlas
    ? [atlas.left, atlas.top, atlas.left + atlas.width, atlas.top + atlas.width]
    : (empty && detail?.border) || [0, 0, 0, 0]
  const at = (n: number, middle: number, size: number) => (n - middle + size / 2) * factor
  // To plan, all squares fit next to the panel, also where that leaves a border.
  const planning = tool === 'plan'
  const limits =
    planning || props.background === 'plain' || right <= left
      ? undefined
      : {
          left: at(left, extent.x, extent.width),
          top: at(top, extent.y, extent.depth),
          right: at(right, extent.x, extent.width),
          bottom: at(bottom, extent.y, extent.depth),
        }
  const close = useCallback(() => lay(undefined), [])
  const map = (
    <PanZoom
      label="Factory map"
      limits={limits}
      bottomMargin={24}
      insetSelector={props.fitSite || planning ? '.site-tools' : undefined}
      width={extent.width * factor}
      height={extent.depth * factor}
      maxScale={Math.max(6, 35 / factor)}
      minRatio={0.0009}
      minInitial={0.01}
      fitKey={extent.x + '-' + extent.y + '-' + props.world.name}
      overlay={(pan) => (
        <>
          <BlueprintCanvas
            {...props}
            world={sorted}
            faint={faint}
            extent={extent}
            factor={factor}
            pan={pan}
          />
          <NearFloors
            stacks={stacks}
            at={(s) => [
              pan.x + at(s.x, extent.x, extent.width) * pan.scale,
              pan.y + at(s.y, extent.y, extent.depth) * pan.scale,
            ]}
            k={factor * pan.scale}
            floor={floor}
            choose={(s, index) => choose(index === null ? undefined : { key: s.key, index })}
            spread={(s) => lay(s.key)}
          />
        </>
      )}
    />
  )
  return (
    <>
      {map}
      {wide && (
        <FloorPlans
          stack={wide}
          terrain={props.terrain}
          selected={props.selected}
          onPick={props.onPick}
          onClose={close}
        />
      )}
    </>
  )
}
// Offers the floors of the building nearest to the middle, once it is large enough to read.
function NearFloors({
  stacks,
  at,
  k,
  floor,
  choose,
  spread,
}: {
  stacks: Stack[]
  at: (s: Stack) => [number, number]
  k: number
  floor?: { key: string; index: number }
  choose: (s: Stack, index: number | null) => void
  spread: (s: Stack) => void
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [room, measure] = useState([0, 0])
  useEffect(() => {
    const el = ref.current?.parentElement
    if (!el) return
    const watch = new ResizeObserver(() => measure([el.clientWidth, el.clientHeight]))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  let near: Stack | undefined,
    best = Infinity
  for (const s of k > 2 ? stacks : []) {
    const [x, y] = at(s)
    const dx = Math.abs(x - room[0] / 2),
      dy = Math.abs(y - room[1] / 2)
    if (dx > (room[0] + s.width * k) / 2 || dy > (room[1] + s.depth * k) / 2) continue
    if (dx + dy < best) {
      best = dx + dy
      near = s
    }
  }
  return (
    <>
      <span ref={ref} hidden />
      {near && (
        <FloorBar
          stack={near}
          floor={floor?.key === near.key ? floor.index : null}
          choose={(i) => choose(near, i)}
          spread={() => spread(near)}
        />
      )}
    </>
  )
}
