import { useMemo, useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import type { Objective, Search } from '../core/optimize'
import { useOptimize } from '../desktop/calculate'
import { type Project } from '../core/project'
import type { Plan } from '../core/plan'
import { byRecipe, fmt, nameOf } from '../core/catalog'
import { Button, Modal, Select, Toggle } from '../components/UI'
export function OptimizeDialog({
  project,
  solution,
  onClose,
  onApply,
  unlocks,
}: {
  unlocks?: string[]
  project: Project
  solution: Plan
  onClose: () => void
  onApply: (p: Project) => void
}) {
  const [goal, set] = useState<Objective>('machines')
  const [resource, select] = useState(Object.keys(solution.required)[0])
  const [alts, allow] = useState(true),
    [clocks, vary] = useState(false)
  const [index, choose] = useState(0)
  const [useSave, limit] = useState(!!unlocks)
  const saved = useMemo(
    () => unlocks?.filter((id) => byRecipe.get(id)?.name.startsWith('Alternate: ')),
    [unlocks],
  )
  const missing =
    useSave && saved
      ? solution.steps.filter(
          (t) => t.recipe?.name.startsWith('Alternate: ') && !saved.includes(t.recipe.id),
        )
      : []
  const search = useMemo(
    (): Search => ({
      objective: goal,
      resource,
      alternates: alts ? (useSave && saved ? saved : 'all') : 'none',
      clocks: clocks ? [50, 75, 100, 150, 200, 250] : undefined,
      trials: 110,
    }),
    [goal, resource, alts, clocks, useSave, saved],
  )
  const { result, ready } = useOptimize(project, search)
  const candidate = result.choices[index] ?? result.best
  const p = candidate.plan
  const methods = p.steps.filter(
    (s) => s.recipe && s.recipe.id !== solution.steps.find((t) => t.item === s.item)?.recipe?.id,
  )
  return (
    <Modal
      title="Optimize production"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep current</Button>
          <Button
            className="primary"
            disabled={!ready || candidate === result.baseline || missing.length > 0}
            onClick={() =>
              onApply({
                ...candidate.project,
                route: project.route,
                guide: project.guide ? { ...project.guide, done: [] } : undefined,
              })
            }
          >
            <Sparkles />
            Use this plan
          </Button>
        </>
      }
    >
      <label>
        Minimize
        <Select
          label="Optimization goal"
          value={goal}
          onChange={(v) => {
            choose(0)
            set(v as Objective)
          }}
          options={[
            ['machines', 'Machine count'],
            ['space', 'Machine footprint'],
            ['power', 'Average power'],
            ...(resource ? [['resource', 'Raw input'] as const] : []),
          ]}
        />
      </label>
      {goal === 'resource' && (
        <Select
          value={resource}
          label="Input to minimize"
          options={Object.keys(solution.required).map((id) => [id, nameOf(id)])}
          onChange={(v) => {
            choose(0)
            select(v)
          }}
        />
      )}
      <div className="optim-toggles">
        <Toggle
          value={alts}
          onChange={(v) => {
            choose(0)
            allow(v)
          }}
        >
          Allow alternate recipes
        </Toggle>
        {saved && (
          <Toggle
            value={useSave}
            onChange={(v) => {
              choose(0)
              limit(v)
            }}
          >
            Only alternates from open save ({saved.length})
          </Toggle>
        )}
        <Toggle
          value={clocks}
          onChange={(v) => {
            choose(0)
            vary(v)
          }}
        >
          Try clock limits up to 250%
        </Toggle>
      </div>
      {missing.map((t) => (
        <p className="problem" key={t.item}>
          {t.recipe!.name} is fixed in your plan and missing from this save. Reset it in Recipes before
          optimizing.
        </p>
      ))}
      <p className="fine">
        Selected recipe overrides stay fixed.{' '}
        {useSave && saved
          ? 'Standard recipes are assumed available. Check milestones and shards before building.'
          : 'Check alternate unlocks and power shards before building.'}
      </p>
      {result.choices.length > 1 && (
        <Select
          label="Optimization result"
          value={result.choices.indexOf(candidate)}
          onChange={(v) => choose(+v)}
          options={result.choices.map((c, i) => [
            i,
            `${i + 1} · ${fmt(c.plan.count)} machines · ${fmt(c.plan.power, 1)} MW${c === result.baseline ? ' · current' : ''}`,
          ])}
        />
      )}
      {(
        [
          ['Machines', solution.count, p.count],
          ['Average MW', solution.power, p.power],
          ['Machine area (m²)', result.baseline.area, candidate.area],
          ['Power shards', solution.shards, p.shards],
          ...Object.keys({ ...solution.required, ...p.required }).map(
            (k) => [nameOf(k) + '/min', solution.required[k] ?? 0, p.required[k] ?? 0] as const,
          ),
        ] as const
      ).map(([key, a, b]) => (
        <div key={key} className="metric">
          {key}
          <span className="row">
            {fmt(a)}
            <ArrowRight />
            <b>{fmt(b)}</b>
          </span>
        </div>
      ))}
      {methods.map((s) => (
        <p key={s.item}>
          {s.recipe!.name} · {fmt(s.count)} × {fmt(s.clock, 3)}%
        </p>
      ))}
      {p.issues.map((i, n) => (
        <p key={n} className="problem">
          {i.message}
        </p>
      ))}
      <p className="fine">
        {result.evaluated} combinations considered. Feasible plans come first. A bounded search can miss
        a better combination.
      </p>
    </Modal>
  )
}
