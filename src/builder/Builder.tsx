import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Box,
  Check,
  CircleCheck,
  Gamepad2,
  Grid2X2,
  LayoutGrid,
  Lock,
  Redo2,
  Undo2,
  Zap,
} from 'lucide-react'
import { belts, byRecipe, designers, fmt, nameOf, primary } from '../core/catalog'
import type { Plan } from '../core/plan'
import type { Project } from '../core/project'
import { Button, IconButton, Select } from '../components/UI'
import { Picture } from '../components/Picture'
import { useSupply } from '../inventory/useSupply'
import { fromPlan, planSummary, useDesigns } from './designs'
import { useFactories } from './factories'
import { FactoryPage } from './FactoryPage'
import { BeltDetails, PartDetails, RecipePicker } from './Details'
import { FloorPlan, toolName, type Tool } from './Floor'
import { blockersOf } from './join'
import { lessons, type Lesson } from './lessons'
import { boardLayout } from './model'
import { reroute } from './route'
import { grade, simulate } from './simulate'
import { SendDialog } from './SendDialog'
import { Stars, Start } from './Start'
import { hasUnlocked, locksOf, partRecipe, unlockLabel } from './unlocks'
import { wirePoles } from './power'
import {
  beltLength,
  blockedBy,
  findPart,
  freshId,
  INPUT,
  isEdge,
  isMachine,
  labelOf,
  LIFT,
  machineTypes,
  MAX_PARTS,
  maxFloors,
  MERGER,
  OUTPUT,
  powerOf,
  same,
  settle,
  span,
  SPLITTER,
  type Belt,
  type Board,
  type Part,
  type PortRef,
} from './workshop'

const FactoryView = lazy(() => import('../components/FactoryView'))

export default function Builder({
  active,
  project,
  plan,
  unlocks,
  wanted,
  clear,
}: {
  active: boolean
  project: Project
  plan?: Plan
  unlocks?: string[]
  // Another page asked for a lesson, or for the current plan as a puzzle.
  wanted?: string
  clear: () => void
}) {
  const designs = useDesigns()
  const { board, edit, undo, redo } = designs
  const factories = useFactories()
  const [joining, setJoining] = useState(false)
  const supply = useSupply()
  const done = supply.inventory?.progress.done
  const [home, goHome] = useState(false)
  const [tool, hold] = useState<Tool>()
  const [selected, select] = useState('')
  const [floor, setFloor] = useState(1)
  const [view, setView] = useState<'floor' | '3d'>('floor')
  const [poles, showPoles] = useState(false)
  const [asking, ask] = useState<{ machine: string }>()
  const [sending, send] = useState(false)
  const [note, setNote] = useState<{ text: string }>()
  const say = (text: string) => setNote({ text })
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(undefined), 4200)
    return () => clearTimeout(timer)
  }, [note])
  const lesson = lessons.find((l) => l.id === board?.lesson)
  const flow = useMemo(() => (board ? simulate(board) : undefined), [board])
  const layout = useMemo(
    () => (board && flow && view === '3d' ? boardLayout(board, flow) : undefined),
    [board, flow, view],
  )
  const score = board && flow ? grade(board, flow) : undefined
  const length = board?.belts.reduce((n, l) => n + beltLength(l.path), 0) ?? 0
  const stars = lesson && score?.works ? 1 + Number(score.smooth) + Number(length <= lesson.belt) : 0
  const { award } = designs
  useEffect(() => {
    if (lesson && stars) award(lesson.id, stars)
  }, [lesson, stars, award])

  const settleIn = () => {
    setJoining(false)
    goHome(false)
    hold(undefined)
    select('')
    setFloor(1)
    setView('floor')
  }
  function learn(l: Lesson) {
    const old = designs.designs.find((d) => d.board.lesson === l.id)
    if (old) designs.select(old.id)
    else designs.create({ ...structuredClone(l.board), name: l.name, lesson: l.id })
    settleIn()
  }
  function puzzle() {
    if (!plan) return
    const b = fromPlan(project, plan, 3)
    if (!b.want?.length) {
      say('This plan has no machines the builder supports yet. It handles solid parts.')
      return
    }
    designs.create(b)
    settleIn()
  }
  useEffect(() => {
    if (!wanted) return
    if (wanted === 'plan') puzzle()
    else {
      const l = lessons.find((v) => v.id === wanted)
      if (l) learn(l)
    }
    clear()
    // Requests arrive once. Later renders must not open them again.
  }, [wanted])

  const change = (p: Part) => {
    if (!board) return
    const old = findPart(board, p.id)!
    const fixed = settle(board, p)
    const next = { ...board, parts: board.parts.map((v) => (v.id === p.id ? fixed : v)) }
    const why = blockedBy(next, fixed)
    if (why && !blockedBy(board, old)) {
      say(why + '.')
      return
    }
    const shifted = (['x', 'z', 'turn', 'floor', 'to', 'exit'] as const).some((k) => old[k] !== fixed[k])
    // A belt cannot follow its lift to another floor.
    const belts =
      old.to === fixed.to
        ? next.belts
        : next.belts.filter((l) => !(l.from.part === p.id && l.from.port === 1))
    edit(shifted ? reroute({ ...next, belts }, [p.id]) : next)
  }
  const turn = () => {
    if (tool) hold({ ...tool, turn: (tool.turn + 1) % 4 })
    else {
      const p = board && findPart(board, selected)
      if (p && !isEdge(p.type)) change({ ...p, turn: (p.turn + 1) % 4 })
    }
  }
  const locked = (id: string) => !!lesson?.board.parts.some((p) => p.id === id)
  const remove = () => {
    if (!board || !selected) return
    if (locked(selected)) {
      say('This connection belongs to the lesson. You can move it.')
      return
    }
    edit(
      reroute({
        ...board,
        parts: board.parts.filter((p) => p.id !== selected),
        belts: board.belts.filter(
          (l) => l.id !== selected && l.from.part !== selected && l.to.part !== selected,
        ),
      }),
    )
    select('')
  }
  const copy = () => {
    const p = board && findPart(board, selected)
    if (!p || locked(p.id)) return
    const { id: _, x: _x, z: _z, ...rest } = p
    hold(rest)
    select('')
  }
  const place = (p: Omit<Part, 'id'>) => {
    if (!board) return
    if (board.parts.length >= MAX_PARTS) {
      say('This design is full. Split it into two blueprints.')
      return
    }
    const id = freshId(board, 'p')
    edit(reroute({ ...board, parts: [...board.parts, { ...p, id }] }))
    select(id)
  }
  // Keyboard placement: the free spot nearest to the middle.
  const drop = (t: Tool) => {
    if (!board) return
    const reach = designers[board.tier - 1] / 2
    const spots: [number, number][] = []
    for (let x = -reach; x <= reach; x++) for (let z = -reach; z <= reach; z++) spots.push([x, z])
    spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
    for (const [x, z] of spots) {
      const p = settle(board, { ...t, id: '', x, z, floor })
      if (!blockedBy(board, p)) {
        place(p)
        hold(undefined)
        return
      }
    }
    say('There is no free spot left on this floor.')
  }
  const connect = (from: PortRef, to: PortRef) => {
    if (!board) return
    if (from.part === to.part) return
    const id = freshId(board, 'b')
    const line: Belt = { id, from, to, tier: board.belt }
    const next = reroute({
      ...board,
      belts: [...board.belts.filter((l) => !same(l.from, from) && !same(l.to, to)), line],
    })
    edit(next)
    if (!next.belts.find((l) => l.id === id)?.path)
      say('There is no room for this belt yet. Move or turn a part and it will find its way.')
  }
  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('dialog[open]')) return
      if (!board || home || joining) return
      const mod = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase()
      if (mod && (k === 'z' || k === 'y')) {
        e.preventDefault()
        if (k === 'y' || e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && k === 'd') {
        e.preventDefault()
        copy()
        return
      }
      if (mod || e.altKey) return
      if (k === 'r') turn()
      else if (k === 'delete' || k === 'backspace') remove()
      else if (k === 'escape') {
        hold(undefined)
        select('')
      } else if (k.startsWith('arrow') && selected) {
        const p = findPart(board, selected)
        if (!p) return
        e.preventDefault()
        const n = e.shiftKey ? 4 : 1
        change({
          ...p,
          x: p.x + (k === 'arrowright' ? n : k === 'arrowleft' ? -n : 0),
          z: p.z + (k === 'arrowdown' ? n : k === 'arrowup' ? -n : 0),
        })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const toast = (note || designs.problem || factories.problem) && (
    <div className="bp-note surface" role="status">
      {note?.text ?? (designs.problem || factories.problem)}
    </div>
  )
  if (joining && factories.site)
    return (
      <FactoryPage
        key={factories.id}
        active={active}
        factories={factories}
        designs={designs.designs}
        supply={supply}
        unlocks={unlocks}
        openDesign={(id) => {
          designs.select(id)
          settleIn()
        }}
        goHome={() => {
          setJoining(false)
          goHome(true)
        }}
        say={say}
        toast={toast}
      />
    )
  if (!board || !flow || home)
    return (
      <>
        <Start
          designs={{
            ...designs,
            create: (b) => {
              designs.create(b)
              settleIn()
            },
            select: (id) => {
              designs.select(id)
              settleIn()
            },
          }}
          factories={factories}
          openFactory={(id) => {
            if (id) factories.select(id)
            else factories.create()
            setJoining(true)
          }}
          done={done}
          planName={project.name}
          fromPlan={puzzle}
          learn={learn}
          close={board ? () => goHome(false) : undefined}
          say={say}
        />
        {toast}
      </>
    )

  const part = findPart(board, selected),
    belt = board.belts.find((l) => l.id === selected)
  const locks = done ? locksOf(board, done, unlocks) : undefined
  const list = planSummary(board)
  const kit = lesson?.kit ?? [...machineTypes, SPLITTER, MERGER, LIFT]
  const trouble = flow.issues.filter((i) => i.bad),
    hints = flow.issues.filter((i) => !i.bad)
  const makes = Object.entries(flow.made)
  const blockers = blockersOf(board)
  const toolFor = (type: string): Tool => ({
    type,
    turn: 0,
    floor,
    ...(type === LIFT ? { to: floor < board.floors ? floor + 1 : floor - 1, exit: 0 } : {}),
    ...(type === INPUT ? { item: 'Desc_OreIron_C', rate: 60 } : {}),
  })
  function take(type: string, keyboard = false) {
    select('')
    setView('floor')
    if (type === LIFT && board!.floors < 2) {
      say('Add a second floor first. The floor buttons are above the plan.')
      return
    }
    if (isMachine(type)) {
      const allowed = lesson?.recipes.filter((r) => byRecipe.get(r)?.machine === type)
      if (allowed?.length === 1) {
        const t = { ...toolFor(type), recipe: allowed[0] }
        if (keyboard) drop(t)
        else hold(t)
      } else ask({ machine: type })
      return
    }
    if (keyboard) drop(toolFor(type))
    else hold(toolFor(type))
  }
  const trayButton = (key: string, t: Tool | undefined, type: string, label: string, small?: string) => {
    const need = done && partRecipe(type, board.belt)
    const shut = !!need && !hasUnlocked(need, done)
    return (
      <button
        key={key}
        className="bp-tool"
        aria-pressed={!!tool && tool.type === type && (!t || tool.recipe === t.recipe)}
        title={shut ? `${label} · locked until ${unlockLabel(need)}` : label}
        onPointerDown={(e) => {
          if (e.button || !t) return
          select('')
          setView('floor')
          e.currentTarget.releasePointerCapture?.(e.pointerId)
          hold(t)
        }}
        onClick={(e) => {
          // Enter and Space report no pointer detail.
          if (!e.detail) {
            if (t) drop(t)
            else take(type, true)
          } else if (!t) take(type)
        }}
      >
        {type === SPLITTER || type === MERGER || type === LIFT || isEdge(type) ? (
          <span className={'bp-badge ' + (isEdge(type) ? type : '')}>
            {type === SPLITTER ? (
              'S'
            ) : type === MERGER ? (
              'M'
            ) : type === LIFT ? (
              '↑'
            ) : type === INPUT ? (
              <ArrowDownToLine />
            ) : (
              <ArrowUpFromLine />
            )}
          </span>
        ) : (
          <Picture
            id={(small && t?.recipe && primary(byRecipe.get(t.recipe)!)) || type}
            size="machine"
          />
        )}
        <span>
          {label}
          {small && <small>{small}</small>}
        </span>
        {shut && <Lock className="bp-shut" />}
      </button>
    )
  }
  const direct = (type: string) => {
    const allowed = lesson?.recipes.filter((r) => byRecipe.get(r)?.machine === type)
    if (!isMachine(type)) return type === LIFT && board.floors < 2 ? undefined : toolFor(type)
    return allowed?.length === 1 ? { ...toolFor(type), recipe: allowed[0] } : undefined
  }
  const resize = (patch: Partial<Board>) => {
    const next = { ...board, ...patch }
    next.floors = Math.min(next.floors, maxFloors(next.tier))
    if (board.parts.some((p) => span(p)[1] > next.floors)) {
      say('Move the parts off the top floor first.')
      return
    }
    // Boundary connections move with the walls.
    const reach = designers[next.tier - 1] / 2,
      was = designers[board.tier - 1] / 2
    next.parts = board.parts.map((p) =>
      isEdge(p.type)
        ? settle(next, {
            ...p,
            x: Math.abs(p.x) === was ? Math.sign(p.x) * reach : p.x,
            z: Math.abs(p.z) === was ? Math.sign(p.z) * reach : p.z,
          })
        : p,
    )
    edit(reroute(next))
    setFloor((f) => Math.min(f, next.floors))
    if (next.parts.some((p) => blockedBy(next, p)))
      say('Some parts no longer fit. They are marked in red.')
  }
  const goalText = board.goal
    ? `${fmt(score!.made)} of ${fmt(board.goal.rate)} ${nameOf(board.goal.item)}/min`
    : ''
  return (
    <div className="bp">
      <aside className="bp-tray surface" aria-label="Parts" data-tour="parts">
        <h2>{list.length ? 'To place' : 'Parts'}</h2>
        {list.map((w) =>
          trayButton(
            w.recipe,
            {
              type: w.machine,
              turn: 0,
              floor,
              recipe: w.recipe,
              clock: w.clock < 100 ? w.clock : undefined,
            },
            w.machine,
            w.name,
            w.placed >= w.count ? 'All placed' : `${w.count - w.placed} left`,
          ),
        )}
        {list.length > 0 && <h2>More parts</h2>}
        {kit.map((type) =>
          trayButton(
            type,
            direct(type),
            type,
            isMachine(type) ? nameOf(type) : labelOf({ id: '', type, x: 0, z: 0, turn: 0, floor }),
          ),
        )}
        {!lesson && (
          <>
            {trayButton(INPUT, toolFor(INPUT), INPUT, 'Input', 'Items arrive')}
            {trayButton(OUTPUT, toolFor(OUTPUT), OUTPUT, 'Output', 'Items leave')}
          </>
        )}
      </aside>
      <div className="bp-stage">
        <div className="bp-bar surface">
          <IconButton label="All blueprints and lessons" onClick={() => goHome(true)}>
            <LayoutGrid />
          </IconButton>
          {factories.site?.blocks.some((k) => k.design === designs.id) && (
            <Button className="subtle" onClick={() => setJoining(true)}>
              <ArrowLeft /> {factories.site.name}
            </Button>
          )}
          {lesson ? (
            <b className="bp-name">{lesson.name}</b>
          ) : (
            <input
              className="bp-name"
              aria-label="Blueprint name"
              value={board.name}
              maxLength={40}
              onChange={(e) => edit({ ...board, name: e.target.value || ' ' })}
              onBlur={(e) => !e.target.value.trim() && edit({ ...board, name: 'My blueprint' })}
            />
          )}
          {!lesson && (
            <>
              <Select
                label="Designer size"
                value={board.tier}
                options={designers.map((n, i) => [i + 1, `Mk.${i + 1} · ${n / 8}×${n / 8}`] as const)}
                onChange={(v) => resize({ tier: +v })}
              />
              <Select
                label="New belts"
                value={board.belt}
                options={belts.map((n, i) => [i + 1, `Mk.${i + 1} belt · ${n}`] as const)}
                onChange={(v) => edit({ ...board, belt: +v })}
              />
              <div className="bp-floors" role="group" aria-label="Floors">
                {Array.from({ length: maxFloors(board.tier) }, (_, i) => i + 1).map((n) =>
                  n <= board.floors ? (
                    <button key={n} aria-pressed={floor === n} onClick={() => setFloor(n)}>
                      F{n}
                    </button>
                  ) : n === board.floors + 1 ? (
                    <button key={n} onClick={() => resize({ floors: n })} title="Add a floor">
                      + Floor
                    </button>
                  ) : null,
                )}
                {board.floors > 1 && floor === board.floors && (
                  <button
                    title="Remove this empty floor"
                    aria-label={'Remove floor ' + floor}
                    onClick={() => resize({ floors: board.floors - 1 })}
                  >
                    −
                  </button>
                )}
              </div>
            </>
          )}
          <i className="bp-gap" />
          <IconButton label="Undo change" disabled={!designs.canUndo} onClick={undo}>
            <Undo2 />
          </IconButton>
          <IconButton label="Redo change" disabled={!designs.canRedo} onClick={redo}>
            <Redo2 />
          </IconButton>
          <IconButton label="Show power poles" aria-pressed={poles} onClick={() => showPoles(!poles)}>
            <Zap />
          </IconButton>
          <Button
            className="subtle"
            aria-pressed={view === '3d'}
            onClick={() => setView(view === '3d' ? 'floor' : '3d')}
          >
            {view === '3d' ? <Grid2X2 /> : <Box />}
            {view === '3d' ? 'Edit' : '3D'}
          </Button>
        </div>
        <div className="bp-area" data-tour="floor">
          {view === '3d' && layout ? (
            <Suspense fallback={<div className="loading">Opening 3D…</div>}>
              <FactoryView
                layout={layout}
                name={board.name}
                selected={selected || null}
                onPick={(id) => select(id && !id.startsWith('pole') ? id : '')}
                fallbackLabel="Back to the floor"
                onFallback={() => setView('floor')}
              />
            </Suspense>
          ) : (
            <FloorPlan
              board={board}
              flow={flow}
              floor={floor}
              selected={selected}
              select={select}
              tool={tool}
              dropped={() => hold(undefined)}
              place={place}
              move={change}
              connect={connect}
              say={say}
              poles={poles}
            />
          )}
          {toast}
        </div>
      </div>
      <aside className="bp-side surface" aria-label="Blueprint status" data-tour="status">
        {part ? (
          <PartDetails
            key={part.id}
            board={board}
            part={part}
            flow={flow}
            change={change}
            turn={turn}
            copy={copy}
            remove={remove}
            connect={connect}
            disconnect={(id) =>
              edit(reroute({ ...board, belts: board.belts.filter((l) => l.id !== id) }))
            }
            recipes={lesson?.recipes}
            done={done}
            fixed={locked(part.id)}
          />
        ) : belt ? (
          <BeltDetails
            board={board}
            belt={belt}
            flow={flow}
            remove={remove}
            setTier={(tier, all) =>
              edit({
                ...board,
                belt: all ? tier : board.belt,
                belts: board.belts.map((l) => (all || l.id === belt.id ? { ...l, tier } : l)),
              })
            }
          />
        ) : null}
        {board.goal && (
          <section className={'bp-goal' + (score!.works ? ' won' : '')}>
            <div className="bp-title">
              <Picture id={board.goal.item} />
              <div>
                <h2>{lesson ? lesson.goal : 'Goal'}</h2>
                <p>{goalText}</p>
              </div>
            </div>
            <progress value={Math.min(1, score!.made / board.goal.rate)} aria-label="Goal progress" />
            {lesson && (
              <ul className="bp-checks">
                {(
                  [
                    [score!.works, 'It works'],
                    [score!.smooth, 'Every machine runs at 100%'],
                    [
                      score!.works && length <= lesson.belt,
                      `At most ${lesson.belt} m of belt (${fmt(length, 0)} m now)`,
                    ],
                  ] as const
                ).map(([ok, text]) => (
                  <li key={text} data-done={ok || undefined}>
                    {ok ? <CircleCheck /> : <i />}
                    {text}
                  </li>
                ))}
              </ul>
            )}
            {lesson && score!.works && (
              <div className="bp-win" role="status">
                <Stars n={stars} />
                {lessons[lessons.indexOf(lesson) + 1] ? (
                  <Button
                    className="primary"
                    onClick={() => learn(lessons[lessons.indexOf(lesson) + 1])}
                  >
                    Next lesson
                  </Button>
                ) : (
                  <Button className="primary" onClick={() => goHome(true)}>
                    Build your own
                  </Button>
                )}
              </div>
            )}
          </section>
        )}
        {lesson && !score!.works && (
          <section>
            <h2>How to</h2>
            <ol className="bp-steps">
              {lesson.teach.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
          </section>
        )}
        {!part && !belt && (
          <>
            {!lesson && (
              <section>
                <h2>{makes.length ? 'Making now' : 'Your blueprint'}</h2>
                {makes.map(([id, n]) => (
                  <div className="metric" key={id}>
                    <Picture id={id} size="tiny" />
                    <span>{nameOf(id)}</span>
                    <b>{fmt(n)}/min</b>
                  </div>
                ))}
                {!makes.length && (
                  <p>
                    Drag a part onto the floor. Then drag from an orange output dot to a blue input dot
                    to lay a belt.
                  </p>
                )}
                <div className="metric">
                  <Zap />
                  <span>Power</span>
                  <b>{fmt(powerOf(board), 1)} MW</b>
                </div>
              </section>
            )}
            <section>
              <h2>{trouble.length ? 'To fix' : board.belts.length ? 'Flow check' : 'Tips'}</h2>
              {[...trouble, ...hints].slice(0, 7).map((i) => (
                <button
                  key={i.id + i.text}
                  className={'bp-issue' + (i.bad ? ' bad' : '')}
                  onClick={() => {
                    const p = findPart(board, i.id)
                    if (p) setFloor(p.floor)
                    select(i.id)
                    setView('floor')
                  }}
                >
                  <AlertTriangle />
                  <span>{i.text}</span>
                </button>
              ))}
              {!flow.issues.length && board.belts.length > 0 && (
                <p className="bp-good">
                  <Check /> Everything flows.
                </p>
              )}
              {!board.belts.length && !flow.issues.length && (
                <p>R turns a part. Hold Shift to place several.</p>
              )}
            </section>
            {!lesson && locks && locks.length > 0 && (
              <section className="bp-lockbox">
                <b>
                  <Lock /> Locked in your save
                </b>
                <ul>
                  {locks.map((l) => (
                    <li key={l.what}>
                      {l.what} <span>{l.label}</span>
                    </li>
                  ))}
                </ul>
                <p>Keep building. You can place it once you unlock these.</p>
              </section>
            )}
          </>
        )}
        <Button className="primary full bp-export" onClick={() => send(true)}>
          <Gamepad2 /> Use this blueprint
        </Button>
      </aside>
      {asking && (
        <RecipePicker
          machine={asking.machine}
          allowed={lesson?.recipes}
          done={done}
          onClose={() => ask(undefined)}
          onPick={(recipe) => {
            hold({ ...toolFor(asking.machine), recipe })
            ask(undefined)
          }}
        />
      )}
      {sending && (
        <SendDialog
          board={board}
          locks={locks}
          blockers={[
            ...blockers,
            ...(!blockers.length && wirePoles(board).missing.length
              ? ['Leave a free spot near each machine for a power pole.']
              : []),
          ]}
          onClose={() => send(false)}
        />
      )}
      {tool && (
        <span className="visually-hidden" role="status">
          {toolName(tool)} in hand
        </span>
      )}
    </div>
  )
}
