import { useMemo, useState } from 'react'
import { Map as MapIcon, RotateCcw, ClipboardList, UnfoldVertical, FoldVertical } from 'lucide-react'
import { connectionPreview, stackPreview } from '../core/connectionPreview'
import type { Proposal } from '../core/share'
import { routeLayout } from '../scene/routeLayout'
import FactoryView from './FactoryView'
import { Button, IconButton, Modal, Select } from './UI'
import { Sheets } from './Sheets'

type Props = { data: Proposal; close: () => void; details: () => void }
type Drawing = NonNullable<ReturnType<typeof connectionPreview> | ReturnType<typeof stackPreview>>

export default function ConnectionPreview(props: Props) {
  const { data } = props
  const drawing = useMemo(() => (data.focus ? connectionPreview(data) : stackPreview(data)), [data])
  if (!drawing)
    return (
      <Modal
        title={data.focus ? 'Connection unavailable' : 'Stack unavailable'}
        onClose={props.close}
        actions={<Button onClick={props.details}>Plan details</Button>}
      >
        <p>
          {data.focus
            ? data.focus.key +
              ' could not be found on this drawing. Review the plan or ask for an updated connection link.'
            : 'There is no floor drawing for these settings. Review the plan and check its footprint and floor limit.'}
        </p>
      </Modal>
    )
  return <Viewer {...props} drawing={drawing} />
}

function Viewer({ data, drawing, close, details }: Props & { drawing: Drawing }) {
  const { project } = data
  const { route, target, network, clocks } = drawing
  const [floor, level] = useState(drawing.floor)
  const [part, focus] = useState<string | null>(target?.id ?? null)
  const [spread, setSpread] = useState(false)
  const [showSheet, sheet] = useState(false)
  const [reset, again] = useState(0)
  const scene = useMemo(() => {
    const layout = routeLayout(route, project.belt, floor)
    // A machine in this read-only view opens its exact entry in the drawing.
    layout.machines.forEach((m) => {
      m.key = m.id
    })
    return layout
  }, [route, project.belt, floor])
  const machine = route.machines.find((m) => m.id === part)
  const junction = network.find((j) => j.id === part)
  const at = floor || junction?.from || machine?.floor || drawing.floor || 1
  const front = !!target && (target.kind !== 'lift' || target.from !== target.to)
  const [top, fromTop] = useState(front)
  const title = target
    ? project.name
    : project.name + (data.view === 'planner' ? ' · ' + project.rate + '/min' : '')
  if (showSheet)
    return (
      <Sheets
        name={project.name}
        route={route}
        clocks={clocks}
        initial={at}
        initialPart={part ?? ''}
        close={() => sheet(false)}
        show={(n, id) => {
          level(n)
          focus(id || null)
          fromTop(true)
          sheet(false)
        }}
      />
    )
  return (
    <Modal
      title={target ? 'Connection preview' : 'Stack preview'}
      wide
      onClose={close}
      actions={
        <>
          <Button onClick={details}>
            <ClipboardList />
            Plan details
          </Button>
          <Button className="primary" onClick={() => sheet(true)}>
            <MapIcon />
            Floor drawing
          </Button>
        </>
      }
    >
      <div className="connection-preview">
        <div className="connection-context">
          <strong title={title}>{title}</strong>
          <Select
            label="Preview level"
            value={floor}
            onChange={(v) => level(+v)}
            options={[
              [
                0,
                route.decks.length === 1
                  ? 'Entire layout'
                  : 'All ' +
                    route.decks.length +
                    ' floors · ' +
                    route.lifts.length +
                    (route.lifts.length === 1 ? ' lift' : ' lifts'),
              ],
              ...route.decks.map((d) => [d.floor, 'F' + d.floor + ' · ' + d.name] as const),
            ]}
          />
          {!floor && route.decks.length > 1 && (
            <Button
              className="preview-spacing"
              title={spread ? 'Return to actual floor spacing' : 'Increase spacing for inspection only'}
              aria-label="Spread floors"
              aria-pressed={spread}
              onClick={() => setSpread(!spread)}
            >
              {spread ? <FoldVertical /> : <UnfoldVertical />}
              <span>Spread floors</span>
            </Button>
          )}
          <IconButton
            label={target ? 'Return to F' + drawing.floor + ' · ' + target.key : 'Reset stack view'}
            onClick={() => {
              level(drawing.floor)
              focus(target?.id ?? null)
              fromTop(front)
              setSpread(false)
              again((n) => n + 1)
            }}
          >
            <RotateCcw />
          </IconButton>
        </div>
        {drawing.notice && <small className="preview-notice">{drawing.notice}</small>}
        <div className="row-model connection-model">
          <FactoryView
            key={reset}
            layout={scene}
            spread={!floor && spread}
            name={project.name}
            initialTrace={junction?.id}
            initialTop={top}
            selected={machine?.id}
            route={route}
            share={data}
            floor={floor}
            showFloor={level}
            onTraceChange={focus}
            onPick={(id) => {
              focus(id)
              if (id) sheet(true)
            }}
            fallbackLabel="Open floor drawing"
            onFallback={() => sheet(true)}
          />
        </div>
      </div>
    </Modal>
  )
}
