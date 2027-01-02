import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Waypoints,
  Blinds,
  Grid2X2,
  ArrowBigDown,
  ArrowBigUp,
  ArrowDown,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  Footprints,
  LogOut,
  Camera,
  Check,
  Expand,
  Focus,
  Minus,
  Pause,
  Play,
  Plus,
  Scan,
  Shrink,
} from 'lucide-react'
import { BeltTrace } from './BeltTrace'
import { junctions } from '../core/connections'
import type { Proposal } from '../core/share'
import type { Route } from '../core/routing'
import type { Layout } from '../scene/layout'
import { spreadFloors } from '../scene/routeLayout'
import { viewer, type Viewer, type Pose } from '../scene/viewer'
import { useDark } from '../core/appearance'
import { download } from '../core/export'
import { IconButton, useDismiss } from './UI'
import { Picture } from './Picture'
import { nameOf } from '../core/catalog'
import { useArt } from '../core/art'
import { loadModels, scaleLayout, disposeModels } from '../scene/localModels'

type Props = {
  layout: Layout
  spread?: boolean
  route?: Route
  share?: Pick<Proposal, 'project' | 'view'>
  initialTrace?: string
  initialTop?: boolean
  onTraceChange?: (id: string | null) => void
  floor?: number
  showFloor?: (n: number) => void
  selected?: string | null
  onPick: (id: string | null) => void
  name: string
  onExitStreet?: () => void
  focusOnSelect?: boolean
  fallbackLabel?: string
  onFallback?: () => void
}
export default function FactoryView({
  layout: source,
  spread = false,
  route,
  share,
  initialTrace,
  initialTop = false,
  onTraceChange,
  floor,
  showFloor,
  selected = null,
  onPick,
  name,
  onExitStreet,
  fallbackLabel,
  focusOnSelect = false,
  onFallback,
}: Props) {
  const [walking, walk] = useState(!!source.street)
  const layout = useMemo(
    () => (spread && !walking ? spreadFloors(source) : source),
    [spread, source, walking],
  )
  const container = useRef<HTMLDivElement>(null),
    axes = useRef<HTMLCanvasElement>(null)
  const api = useRef<Viewer | null>(null)
  const previous = useRef<Pose | null>(null)
  const lastFloor = useRef(floor)
  // A large floor can still be loading when the user changes the camera.
  // Replay those controls after restoring the previous orientation.
  const pending = useRef<((v: Viewer) => void)[]>([])
  function camera(move: (v: Viewer) => void) {
    if (api.current) move(api.current)
    else pending.current.push(move)
  }
  const dark = useDark()
  const [grid, toggleGrid] = useState(true)
  // Seeing through thousands of parts is slow, and shows less.
  const parts = (source.panels?.length ?? 0) + (source.slabs?.length ?? 0)
  const [chosen, chooseSolid] = useState<boolean>()
  const solid = chosen ?? (!!source.street || parts > 4000)
  const [traceId, trace] = useState<string | null>(initialTrace ?? null)
  const connections = useMemo(() => (route ? junctions(route) : []), [route])
  const network = useMemo(() => {
    if (!connections.length) return []
    const fittings = new Set(layout.fittings?.map((f) => f.id))
    for (const lift of layout.lifts ?? []) fittings.add(lift.id)
    return connections.filter((t) => fittings.has(t.id))
  }, [connections, layout])
  const tracing = traceId ? (network.find((j) => j.id === traceId) ?? network[0]) : undefined
  const highlighted = tracing?.id ?? null
  useEffect(() => {
    api.current?.trace(highlighted)
  }, [highlighted])
  const lastTrace = useRef<string | null>(null)
  useEffect(() => {
    if (highlighted !== lastTrace.current) onTraceChange?.(highlighted)
    lastTrace.current = highlighted
  }, [highlighted, onTraceChange])
  const [error, setError] = useState(false),
    [loaded, setLoaded] = useState(false)
  const [zoom, setZoom] = useState(100)
  const [running, setRunning] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [rate, setRate] = useState(1),
    [menu, setMenu] = useState<'camera' | null>(null)
  const [full, setFull] = useState(false)
  const toolbar = useDismiss<HTMLDivElement>(menu !== null, () => setMenu(null))
  const art = useArt()
  const control = useRef({
    selected,
    focusOnSelect,
    running,
    rate,
    dark,
    grid,
    solid,
    highlighted,
    walking,
  })
  useEffect(() => {
    control.current = {
      selected,
      focusOnSelect,
      running,
      rate,
      dark,
      grid,
      solid,
      highlighted,
      walking,
    }
  })
  useEffect(() => {
    api.current?.appearance(dark, grid, solid)
  }, [dark, grid, solid])
  const pick = useRef(onPick)
  useEffect(() => {
    pick.current = onPick
  }, [onPick])
  useEffect(() => {
    walk(!!source.street)
  }, [source])
  useEffect(() => {
    setLoaded(false)
    setError(false)
    const host = container.current!
    let disposed = false
    void loadModels(layout, art).then((models) => {
      if (disposed) {
        disposeModels(models)
        return
      }
      try {
        const scene = scaleLayout(layout, art, models)
        api.current = viewer(
          host,
          scene,
          {
            onTrace: route ? trace : undefined,
            onPick: (id) => pick.current(id),
            onZoom: setZoom,
            onReady: () => setLoaded(true),
          },
          axes.current,
          models,
        )
        const c = control.current
        // A single deck seen from above would become a roof-only view when
        // returning to All. Reopen the stack at its unobstructed home angle.
        const reveal =
          (layout.spread || (lastFloor.current && !floor)) && previous.current?.preset === 'y'
        if (previous.current && !layout.world && !reveal) api.current.orient(previous.current)
        else if (!previous.current && initialTop && !layout.world) api.current.view('y')
        lastFloor.current = floor
        if (c.walking && !layout.street) api.current.walk(true)
        api.current.appearance(c.dark, c.grid, c.solid)
        api.current.select(c.selected, c.focusOnSelect)
        api.current.trace(c.highlighted)
        api.current.play(c.running ? c.rate : 0)
        for (const move of pending.current.splice(0)) move(api.current)
      } catch (e) {
        disposeModels(models)
        console.warn('3D renderer unavailable', e)
        host.replaceChildren()
        setError(true)
      }
    })
    return () => {
      disposed = true
      if (api.current) previous.current = layout.world ? null : api.current.pose()
      api.current?.destroy()
      api.current = null
    }
  }, [layout, art])
  useEffect(() => {
    api.current?.select(selected, focusOnSelect)
  }, [selected, layout, focusOnSelect])
  useEffect(() => {
    api.current?.play(running ? rate : 0)
  }, [running, rate, layout])
  useEffect(() => {
    function changed() {
      setFull(!!document.fullscreenElement)
    }
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') trace(null)
      if (e.key === 'Escape' && !full && walking) {
        if (onExitStreet) onExitStreet()
        else {
          camera((v) => v.walk(false))
          walk(false)
        }
      }
      if (e.key === 'Escape' && full && !document.fullscreenElement) setFull(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [full, walking, onExitStreet])
  async function expand() {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (full) setFull(false)
    else {
      const host = container.current?.parentElement
      try {
        await host?.requestFullscreen()
      } catch {
        setFull(true)
      }
    }
  }
  async function photo() {
    const blob = await api.current?.snapshot()
    if (blob) download(blob, name + '.png')
  }
  return (
    <div className={'factory-view' + (full ? ' immersive' : '')}>
      <div className="model-canvas" ref={container} />
      <div className={tracing && !walking ? 'model-bounds tracing' : 'model-bounds'} aria-hidden />
      {!loaded && !error && (
        <div className="loading" role="status">
          Rendering factory…
        </div>
      )}
      {error ? (
        <div className="fallback">
          <div className="fallback-layout">
            {layout.machines.slice(0, 36).map((b) => (
              <button key={b.id} onClick={() => onPick(b.key)} title={nameOf(b.machine)}>
                <Picture id={b.machine} size="large" />
                <span>{nameOf(b.machine)}</span>
              </button>
            ))}
          </div>
          <div className="surface">
            <p>3D needs WebGL 2. Enable hardware acceleration in your browser.</p>
            {onFallback && (
              <button onClick={onFallback} className="button">
                {fallbackLabel ?? (layout.world ? 'Open map' : 'Open flow')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {layout.grouped && <div className="grouped-info surface">One model per production step</div>}
          {walking ? (
            <div className="viewer-toolbar surface street-tools">
              <span>Drag to look · WASD to walk · Q/E for height · R to land</span>
              <div className="walk-buttons">
                {(
                  [
                    ['KeyA', 'Step left', ArrowLeft],
                    ['KeyW', 'Walk forward', ArrowUp],
                    ['KeyS', 'Step back', ArrowDown],
                    ['KeyD', 'Step right', ArrowRight],
                    ['KeyQ', 'Lower camera', ArrowBigDown],
                    ['KeyE', 'Raise camera', ArrowBigUp],
                  ] as const
                ).map(([code, label, Icon]) => (
                  <IconButton
                    key={code}
                    label={label}
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId)
                      api.current?.move(code, true)
                    }}
                    onLostPointerCapture={() => api.current?.move(code, false)}
                  >
                    <Icon />
                  </IconButton>
                ))}
              </div>
              <IconButton label="Reset street view" onClick={() => camera((v) => v.reset())}>
                <Scan />
              </IconButton>
              <IconButton label="Street view snapshot" onClick={() => void photo()}>
                <Camera />
              </IconButton>
              <IconButton
                label="Exit street view"
                onClick={() => {
                  if (onExitStreet) onExitStreet()
                  else {
                    camera((v) => v.walk(false))
                    walk(false)
                  }
                }}
              >
                <LogOut />
              </IconButton>
            </div>
          ) : (
            <>
              <div
                className="viewer-toolbar surface"
                ref={toolbar}
                role="group"
                aria-label="View controls"
              >
                {!layout.world && (
                  <>
                    <IconButton
                      className="playback"
                      label={running ? 'Pause belts' : 'Resume belts'}
                      onClick={() => setRunning(!running)}
                    >
                      {running ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
                    </IconButton>
                    <i className="divider" />
                  </>
                )}
                <IconButton label="Zoom out" onClick={() => camera((v) => v.zoom(1 / 1.2))}>
                  <Minus />
                </IconButton>
                <button
                  className="zoom-label"
                  title="Reset zoom"
                  onClick={() => camera((v) => v.zoom(100 / zoom))}
                >
                  {zoom}%
                </button>
                <IconButton label="Zoom in" onClick={() => camera((v) => v.zoom(1.2))}>
                  <Plus />
                </IconButton>
                <i className="divider" />
                <IconButton label="Fit to view" onClick={() => camera((v) => v.reset())}>
                  <Scan />
                </IconButton>
                {!!network.length && (
                  <IconButton
                    label="Trace connections"
                    className="trace-toggle"
                    aria-pressed={!!tracing}
                    onClick={() => {
                      trace(tracing ? null : network[0].id)
                      setMenu(null)
                    }}
                  >
                    <Waypoints />
                  </IconButton>
                )}
                <IconButton
                  label="Top view"
                  title="Top view (T)"
                  className="look-down"
                  onClick={() => camera((v) => v.view('y'))}
                >
                  <Grid2X2 />
                </IconButton>
                {!!layout.panels?.length && (
                  <IconButton
                    label={solid ? 'See through the building' : 'Show the building solid'}
                    aria-pressed={!solid}
                    onClick={() => chooseSolid(!solid)}
                  >
                    <Blinds />
                  </IconButton>
                )}
                <IconButton
                  label="Camera views and snapshot"
                  aria-expanded={menu === 'camera'}
                  onClick={() => setMenu(menu === 'camera' ? null : 'camera')}
                >
                  <Camera />
                </IconButton>
                <IconButton
                  label={full ? 'Exit full screen' : 'Full screen'}
                  onClick={() => void expand()}
                >
                  {full ? <Shrink /> : <Expand />}
                </IconButton>
                {menu === 'camera' && (
                  <div className="pop surface camera-menu">
                    {(
                      [
                        ['iso', 'Isometric'],
                        ['y', 'Top'],
                        ['z', 'Front'],
                        ['x', 'Side'],
                      ] as const
                    ).map(([v, label]) => (
                      <button
                        type="button"
                        key={v}
                        onClick={() => {
                          camera((controller) => controller.view(v))
                          setMenu(null)
                        }}
                      >
                        {label}
                      </button>
                    ))}
                    {!layout.world && (
                      <div className="speed-row" role="group" aria-label="Belt animation speed">
                        <span>Belts</span>
                        {[0.5, 1, 2, 4].map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={v === rate}
                            onClick={() => {
                              setRate(v)
                              setRunning(true)
                            }}
                          >
                            {v}×
                          </button>
                        ))}
                      </div>
                    )}
                    {!layout.street?.land && (
                      <button type="button" aria-pressed={grid} onClick={() => toggleGrid(!grid)}>
                        {layout.ground ? 'Map below' : 'Foundation grid'}
                        {grid && <Check />}
                      </button>
                    )}
                    {layout.physical && (
                      <button
                        type="button"
                        onClick={() => {
                          walk(true)
                          camera((v) => v.walk(true))
                          setMenu(null)
                        }}
                      >
                        <Footprints />
                        Street view
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void photo()
                        setMenu(null)
                      }}
                    >
                      <Camera /> Save PNG
                    </button>
                  </div>
                )}
              </div>
              {route && tracing && !walking && (
                <BeltTrace
                  route={route}
                  network={connections}
                  share={share}
                  visible={network}
                  floor={floor}
                  showFloor={showFloor}
                  current={tracing}
                  choose={trace}
                />
              )}
              <button
                className="axis"
                type="button"
                title="Return to isometric view"
                aria-label="Return to isometric view"
                onClick={() => camera((v) => v.view('iso'))}
              >
                <canvas width={200} height={200} ref={axes} />
                <Focus />
              </button>
            </>
          )}
        </>
      )}
    </div>
  )
}
