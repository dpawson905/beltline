import { useMemo, useState } from 'react'
import { ArrowRight, Backpack, CircleCheck, RotateCcw, Truck, TriangleAlert } from 'lucide-react'
import { byName, fmt, nameOf, unit } from '../core/catalog'
import {
  duration,
  finishTime,
  goalProject,
  nextGoal,
  productionFor,
  saveGoals,
  type Goal,
} from '../core/goals'
import type { Project } from '../core/project'
import { compareParts } from '../core/supplies'
import { useSupply, type LiveSupply } from '../inventory/useSupply'
import { liveGoals } from '../monitor/frm'
import { AmountInput, Button, Sidebar } from '../components/UI'
import { Picture } from '../components/Picture'
import type { PartsRequest } from './CanBuild'
import { kinds, PartsTable, partName, sortParts, SupplyNotes, SupplyPicker } from './PartsTable'

export default function Goals({
  project,
  live,
  onPlan,
  onAddParts,
}: {
  project: Project
  live?: LiveSupply
  onPlan: (p: Project) => void
  onAddParts: (r: PartsRequest) => void
}) {
  const from = useSupply(live)
  const { supply, player, file, inventory, usingLive } = from
  const [picked, pick] = useState('')
  const [minutes, setMinutes] = useState(60)
  const [expanded, expand] = useState(false)
  const listed = usingLive ? live?.milestones : undefined
  const goals = useMemo<Goal[] | undefined>(
    () => (usingLive ? listed && liveGoals(listed) : inventory && saveGoals(inventory)),
    [usingLive, listed, inventory],
  )
  const goal =
    goals?.find((g) => g.id === picked) ?? (goals && nextGoal(goals, inventory?.progress.active))
  const check = (g: Goal) => (supply ? compareParts(g.need, supply, player?.id) : [])
  const rows = goal ? sortParts(check(goal)) : []
  const missing = rows.filter((r) => r.missing)
  const fetching = rows.filter((r) => r.fetch)
  const short = Object.fromEntries(missing.map((r) => [r.id, r.missing]))
  const key = JSON.stringify(short)
  const { miner, purity, clock, belt, pipe } = project
  const production = useMemo(
    () => productionFor(JSON.parse(key), minutes, { miner, purity, clock, belt, pipe }),
    [key, minutes, miner, purity, clock, belt, pipe],
  )
  const making = usingLive ? live?.making : undefined
  const eta = making && missing.length ? finishTime(short, making) : undefined
  const tiers = [...new Set(goals?.map((g) => g.tier))]
  return (
    <>
      <Sidebar title="Goals" expanded={expanded} setExpanded={expand}>
        <section className="plan-section goal-source">
          <SupplyPicker from={from} />
          <Button className="full" onClick={from.refresh}>
            <RotateCcw />
            Use the latest
          </Button>
        </section>
        {supply &&
          tiers.map((tier) => (
            <section className="plan-section" key={tier}>
              <h2>Tier {tier}</h2>
              {goals!
                .filter((g) => g.tier === tier)
                .map((g) => {
                  const lacking = check(g).filter((r) => r.missing).length
                  return (
                    <button
                      type="button"
                      key={g.id}
                      className="pick-row goal-row"
                      aria-pressed={g.id === goal?.id}
                      onClick={() => {
                        pick(g.id)
                        expand(false)
                      }}
                    >
                      <span>
                        {g.name}
                        <small>
                          {g.reason ? 'Locked · ' : ''}
                          {lacking ? `Missing ${kinds(lacking)}` : 'You have the parts'}
                        </small>
                      </span>
                    </button>
                  )
                })}
            </section>
          ))}
      </Sidebar>
      <div className="document surface goal-page">
        <SupplyNotes from={from} />
        {supply && !goals && <p role="status">Waiting for the game to report your milestones…</p>}
        {goals && !goals.length && <p className="empty">Every milestone is unlocked.</p>}
        {supply && goal && (
          <>
            <div className="doc-heading">
              <div>
                <h2>{goal.name}</h2>
                <p>
                  Tier {goal.tier}
                  {goal.reason && ` · ${goal.reason}`}
                  {goal.id === inventory?.progress.active && ' · Selected at the HUB'}
                </p>
              </div>
            </div>
            <p className="build-verdict" role="status">
              {missing.length ? <TriangleAlert /> : fetching.length ? <Truck /> : <CircleCheck />}
              <b>
                {!rows.length
                  ? 'Everything has been handed in.'
                  : missing.length
                    ? `You are short of ${kinds(missing.length)}.`
                    : fetching.length
                      ? `You have it all. Collect ${kinds(fetching.length)} from storage.`
                      : 'You have it all. Hand the parts in at the HUB.'}
              </b>
            </p>
            {!!rows.length && (
              <PartsTable rows={rows} supply={supply} label="Parts for this milestone" />
            )}
            {!!missing.length && (
              <>
                <h3 className="section-spacer">Make what is missing</h3>
                {making && (
                  <p className="goal-now">
                    {eta === undefined
                      ? `Not being made now: ${missing
                          .filter((r) => !(making[r.id] > 0))
                          .map((r) => partName(r.id))
                          .join(', ')}.`
                      : `At your current output: about ${duration(eta)}, if nothing else uses these parts.`}
                  </p>
                )}
                <label className="row goal-time">
                  Finish in (minutes)
                  <AmountInput
                    className="field"
                    label="Finish in minutes"
                    min={1}
                    max={10000}
                    value={minutes}
                    onChange={(n) => setMinutes(n!)}
                  />
                </label>
                {missing.map((r) => {
                  const rate = production.targets[r.id]
                  return (
                    <div className="metric goal-make" key={r.id}>
                      <Picture id={r.id} size="tiny" />
                      <span>
                        {partName(r.id)}
                        <small>
                          {rate ? `${fmt(rate)} ${unit(r.id)} needed` : 'No automated recipe'}
                          {making && ` · making ${fmt(making[r.id] ?? 0)} ${unit(r.id)}`}
                        </small>
                      </span>
                      {!!rate && (
                        <Button
                          aria-label={`Plan ${partName(r.id)}`}
                          onClick={() => onPlan(goalProject(goal.name, r.id, rate, project))}
                        >
                          Plan it
                          <ArrowRight />
                        </Button>
                      )}
                    </div>
                  )
                })}
                {production.error && (
                  <p className="problem">
                    <TriangleAlert />
                    {production.error}
                  </p>
                )}
                {production.plan && (
                  <>
                    <h3 className="section-spacer">Everything together</h3>
                    <div className="goal-totals">
                      {Object.entries(production.plan.counts).map(([id, n]) => (
                        <div className="metric" key={id}>
                          <span>{nameOf(id)}</span>
                          <b>{fmt(n)}</b>
                        </div>
                      ))}
                      {Object.keys(production.plan.required)
                        .sort(byName)
                        .map((id) => (
                          <div className="metric" key={id}>
                            <span>{nameOf(id)}</span>
                            <b>
                              {fmt(production.plan!.required[id])} {unit(id)}
                            </b>
                          </div>
                        ))}
                      <div className="metric">
                        <span>Power</span>
                        <b>{fmt(production.plan.power, 1)} MW</b>
                      </div>
                    </div>
                  </>
                )}
                <Button
                  onClick={() =>
                    onAddParts({
                      plan: goal.name,
                      items: short,
                      ...(file
                        ? { save: { name: file.name, time: file.time }, player: player?.id }
                        : {}),
                    })
                  }
                >
                  <Backpack />
                  Add missing in My inventory
                </Button>
                <p className="fine">
                  Machine counts are for new machines making only the missing parts with standard
                  recipes. They use this plan’s miner, purity, clock, belt and pipe settings and leave
                  out the time to fill belts and start up.
                </p>
              </>
            )}
          </>
        )}
      </div>
    </>
  )
}
