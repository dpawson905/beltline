import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  Factory,
  House,
  PencilRuler,
  Activity,
  Backpack,
  Box,
  Blocks,
  ChevronDown,
  CircleHelp,
  Download,
  FileJson,
  Map as MapIcon,
  Redo2,
  Table2,
  Target,
  Undo2,
  X,
} from 'lucide-react'
import { useProjects } from './core/useProjects'
import { INITIAL, serializeProject } from './core/project'
import { guide } from './core/guide'
import { guideCSV } from './core/progress'
import { START_GUIDE } from './core/guideConfig'
import { planCSV, saveText } from './core/export'
import { Guide } from './components/Guide'
import { AppearanceMenu } from './components/Appearance'
import { Pictures } from './components/Picture'
import { Together } from './components/Together'
import { isVisiting } from './desktop/together'
import { UpdateToast } from './components/Setup'
import { ReviewProposal } from './components/Proposal'
import { BlueprintDialog } from './planner/BlueprintDialog'
import type { BlueprintOptions } from './core/blueprint'
import { ProjectMenu } from './components/Projects'
import { Button, IconButton, useDismiss } from './components/UI'
import { WindowControls } from './components/WindowControls'
import { Rail } from './components/Rail'
import { Tour } from './components/Tour'
import { Planner } from './planner/Planner'
import type { PartsRequest } from './planner/CanBuild'
import type { LiveSupply } from './inventory/useSupply'
import type { SiteRequest } from './world/Siting'
import type { Project } from './core/project'

import type { World } from './world/data'
import type { Alert } from './monitor/alerts'

const FactoryGuide = lazy(() => import('./guide/FactoryGuide'))
const Builder = lazy(() => import('./builder/Builder'))
const Home = lazy(() => import('./home/Home'))
const Explorer = lazy(() => import('./world/Explorer'))
const InventoryEditor = lazy(() => import('./inventory/InventoryEditor'))
const Goals = lazy(() => import('./planner/Goals'))
const Monitor = lazy(() => import('./monitor/Monitor'))
const tabs = [
  ['home', 'Home', 'Home', House],
  ['planner', 'Design', 'Design', PencilRuler],
  ['explorer', 'Save explorer', 'World', MapIcon],
  ['goals', 'Goals', 'Goals', Target],
  ['inventory', 'My inventory', 'Items', Backpack],
  ['live', 'Live monitor', 'Live', Activity],
] as const
// Three ways to design. They share one place in the menu and the plan that is open.
const tools = [
  ['planner', 'Planner', Box],
  ['builder', 'Blueprint builder', Blocks],
  ['guide', 'Factory guide', Factory],
] as const
type Tool = (typeof tools)[number][0]
// A quiet one only replaces an older map of the same friend.
export type Handover = { world: World; spot?: [number, number]; quiet?: boolean }
type Page = (typeof tabs)[number][0] | Tool
const isTool = (page: string): page is Tool => tools.some(([id]) => id === page)
export type PageProps = {
  active: boolean
  onPlan: (p: Project) => void
  exportData: { current: (() => void) | null }
}
export default function App() {
  const library = useProjects()
  const { project, plan, undo, redo, canUndo, canRedo, notice, setNotice } = library
  const [mode, setMode] = useState<Page>(() => {
    try {
      // A reload stays where it was. A fresh start opens your world.
      const last = sessionStorage.getItem('beltline.view') ?? ''
      return isTool(last) ? last : (tabs.find(([id]) => id === last)?.[0] ?? 'home')
    } catch {
      return 'home'
    }
  })
  const [tool, pickTool] = useState<Tool>(isTool(mode) ? mode : 'planner')
  const designing = isTool(mode)
  useEffect(() => {
    try {
      sessionStorage.setItem('beltline.view', mode)
    } catch {
      /* Starts at Home next time */
    }
  }, [mode])
  const exportProject =
    mode === 'guide' && !project.guide
      ? { ...project, guide: { ...START_GUIDE, smoke: project.route?.smoke ?? START_GUIDE.smoke } }
      : project
  const [touring, tour] = useState(false)
  const [toBuild, build] = useState<string>()
  function openBuilder(what: string) {
    build(what)
    select('builder')
  }
  const [visited, visit] = useState(() => new Set<Page>([mode]))
  const [handed, hand] = useState<Handover>()
  const [unlocks, setUnlocks] = useState<string[]>()
  const [pending, requestSite] = useState<SiteRequest>()
  function placeSite(input: SiteRequest) {
    requestSite(input)
    select('explorer')
  }
  const [remote, setRemote] = useState('')
  const [live, setLive] = useState<LiveSupply>()
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [partsWanted, wantParts] = useState<PartsRequest>()
  const saveDownload = useRef<(() => void) | null>(null),
    liveDownload = useRef<(() => void) | null>(null)
  const [design, draw] = useState<BlueprintOptions>()
  const [dialog, show] = useState<'project' | 'help' | null>(null)
  const [open, setOpen] = useState(false)
  const exportBox = useDismiss<HTMLDivElement>(open, () => setOpen(false))
  function select(page: Page) {
    setMode(page)
    if (isTool(page)) pickTool(page)
    visit((last) => new Set(last).add(page))
    show(null)
  }
  function addParts(r: PartsRequest) {
    wantParts(r)
    select('inventory')
  }
  function importFromGame(p: Project) {
    library.add(p)
    select('planner')
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        (mode !== 'planner' && mode !== 'guide') ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        document.querySelector('dialog[open]')
      )
        return
      if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
        event.preventDefault()
        if (event.key.toLowerCase() === 'y' || event.shiftKey) redo()
        else undo()
      }
      if (event.key === '?') show('help')
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [mode, undo, redo])
  return (
    <Pictures remote={remote}>
      <header className="topbar" data-tauri-drag-region="deep">
        <div className="brand-area">
          <button
            type="button"
            className="brand"
            onClick={() => select('home')}
            aria-label="Beltline home"
          >
            <img alt="" src={import.meta.env.BASE_URL + 'beltline.png'} />
            Beltline
          </button>
          {designing && (
            <>
              <i className="divider" />
              <nav className="design-tools" aria-label="Design tools">
                {tools.map(([id, name, Icon]) => (
                  <button
                    type="button"
                    key={id}
                    title={name}
                    aria-label={name}
                    aria-pressed={mode === id}
                    onClick={() => select(id)}
                  >
                    <Icon />
                    <span aria-hidden>{name}</span>
                  </button>
                ))}
              </nav>
              <i className="divider" />
              <button
                type="button"
                className="project-menu"
                title="Manage plans"
                aria-haspopup="dialog"
                onClick={() => show('project')}
              >
                <span>{project.name}</span>
                <ChevronDown />
              </button>
            </>
          )}
        </div>
        <div className="actions">
          {(mode === 'planner' || mode === 'guide') && (
            <>
              <IconButton label="Undo" disabled={!canUndo} onClick={undo}>
                <Undo2 />
              </IconButton>
              <IconButton label="Redo" disabled={!canRedo} onClick={redo}>
                <Redo2 />
              </IconButton>
              <i className="divider" />
            </>
          )}
          <Together
            onWorld={(world, open) => {
              hand({ world, quiet: !open })
              if (open) select('explorer')
            }}
          />
          <AppearanceMenu />
          <IconButton label="Help and game icons" onClick={() => show('help')}>
            <CircleHelp />
          </IconButton>
          {(mode === 'planner' || mode === 'guide' || mode === 'explorer' || mode === 'live') && (
            <div className="export-box" ref={exportBox}>
              <Button
                className="primary export-button"
                aria-expanded={open}
                aria-label="Export"
                onClick={() => setOpen(!open)}
              >
                <Download />
                <span>Export</span>
              </Button>
              {open && (
                <div className="pop surface" onClick={() => setOpen(false)}>
                  {(mode === 'explorer' || mode === 'live') && (
                    <button onClick={() => (mode === 'live' ? liveDownload : saveDownload).current?.()}>
                      <Table2 />
                      {mode === 'live' ? 'Monitor snapshot' : 'World inventory'} CSV
                    </button>
                  )}
                  {designing && (
                    <button
                      onClick={() =>
                        saveText(
                          serializeProject(exportProject),
                          project.name + '.beltline.json',
                          'application/json',
                        )
                      }
                    >
                      <FileJson />
                      Plan JSON
                    </button>
                  )}
                  {mode === 'guide' ? (
                    <button
                      onClick={() => {
                        try {
                          saveText(
                            guideCSV(guide(exportProject)),
                            project.name + ' - Guide.csv',
                            'text/csv',
                          )
                        } catch (e) {
                          setNotice((e as Error).message)
                        }
                      }}
                    >
                      <Table2 />
                      Factory guide CSV
                    </button>
                  ) : (
                    designing &&
                    plan && (
                      <button
                        onClick={() =>
                          saveText(planCSV(plan, project), project.name + ' - Build.csv', 'text/csv')
                        }
                      >
                        <Table2 />
                        Build list CSV
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        <WindowControls />
      </header>
      <Rail
        items={tabs}
        value={isTool(mode) ? 'planner' : mode}
        onChange={(page) => select(page === 'planner' ? tool : page)}
      />
      <main>
        {mode === 'planner' &&
          (plan ? (
            <div className="workspace">
              <Planner
                unlocks={unlocks}
                live={live}
                onAddParts={addParts}
                project={project}
                plan={plan}
                edit={library.edit}
                key={library.index}
                onPlace={placeSite}
                onBuild={() => openBuilder('plan')}
                onTour={() => tour(true)}
              />
            </div>
          ) : (
            <div className="loading surface">
              <p>{library.error}</p>
              <Button onClick={() => library.edit(INITIAL)}>Restore starter plan</Button>
            </div>
          ))}
        <Suspense fallback={<p className="loading">Opening workspace…</p>}>
          {mode === 'guide' && (
            <div className="workspace guide-workspace">
              <FactoryGuide
                project={project}
                key={library.index}
                edit={library.edit}
                onPlan={importFromGame}
                onPlace={placeSite}
                openCurrent={(patch) => {
                  library.edit(patch)
                  select('planner')
                }}
              />
            </div>
          )}
          {visited.has('builder') && (
            <div className="workspace builder" hidden={mode !== 'builder'}>
              <Builder
                active={mode === 'builder'}
                project={project}
                plan={plan ?? undefined}
                unlocks={unlocks}
                wanted={toBuild}
                clear={() => build(undefined)}
              />
            </div>
          )}
          {visited.has('home') && (
            <div className="workspace home" hidden={mode !== 'home'}>
              <Home
                active={mode === 'home'}
                go={select}
                onPlan={importFromGame}
                onSetup={() => show('help')}
                onWorld={(world) => {
                  // Your own newest save does not push a friend's map away.
                  hand((last) => (last?.world.shared && isVisiting() ? last : { world }))
                  setUnlocks(world.recipes?.length ? world.recipes : undefined)
                }}
                onOpen={(world, spot) => {
                  hand({ world, spot })
                  select('explorer')
                }}
              />
            </div>
          )}
          {visited.has('explorer') && (
            <div className="workspace explorer" hidden={mode !== 'explorer'}>
              <Explorer
                onGuide={(p) => {
                  library.add(p)
                  select('guide')
                }}
                handed={handed}
                onRecipes={setUnlocks}
                project={project}
                pending={pending}
                dismiss={() => requestSite(undefined)}
                active={mode === 'explorer'}
                exportData={saveDownload}
                onPlan={importFromGame}
              />
            </div>
          )}
          {visited.has('goals') && (
            <div className="workspace goals" hidden={mode !== 'goals'}>
              <Goals project={project} live={live} onPlan={importFromGame} onAddParts={addParts} />
            </div>
          )}
          {visited.has('inventory') && (
            <div className="workspace inventory-page" hidden={mode !== 'inventory'}>
              <InventoryEditor wanted={partsWanted} clear={() => wantParts(undefined)} />
            </div>
          )}
          {visited.has('live') && (
            <div className="workspace live" hidden={mode !== 'live'}>
              <Monitor
                active={mode === 'live'}
                exportData={liveDownload}
                onPlan={importFromGame}
                setRemote={setRemote}
                setLive={setLive}
                onAlerts={setAlerts}
              />
            </div>
          )}
        </Suspense>
      </main>
      {dialog === 'project' && (
        <ProjectMenu
          library={library}
          view={mode === 'guide' ? 'guide' : 'planner'}
          onClose={() => show(null)}
          onSwitch={(page) => select(page ?? 'planner')}
        />
      )}
      {dialog === 'help' && (
        <Guide
          onClose={() => show(null)}
          onTour={() => {
            show(null)
            tour(true)
          }}
          onLesson={() => openBuilder('ingots')}
        />
      )}
      {touring && (
        <Tour
          go={select}
          onClose={() => tour(false)}
          onLesson={() => {
            tour(false)
            openBuilder('ingots')
          }}
        />
      )}
      <ReviewProposal
        onPlace={(p, blueprint) => placeSite({ project: p, blueprint })}
        accept={(v) => {
          library.add(v.project)
          select(v.view)
          draw(v.design)
        }}
      />
      {design && plan && (
        <BlueprintDialog
          project={project}
          solution={plan}
          initial={design}
          onClose={() => draw(undefined)}
          onPlace={(value) => {
            draw(undefined)
            placeSite(value)
          }}
        />
      )}
      {alerts.length > 0 && mode !== 'live' && !notice && (
        <div className="toast" role="alert">
          <span>
            {alerts[0].title}
            {alerts.length > 1 && ` and ${alerts.length - 1} more`}
          </span>
          <Button
            onClick={() => {
              setAlerts([])
              select('live')
            }}
          >
            Show
          </Button>
          <IconButton label="Dismiss alert" onClick={() => setAlerts([])}>
            <X />
          </IconButton>
        </div>
      )}
      {notice && (
        <div className="toast" role="alert">
          <span>{notice}</span>
          <IconButton label="Dismiss" onClick={() => setNotice('')}>
            <X />
          </IconButton>
        </div>
      )}
      {!notice && (!alerts.length || mode === 'live') && <UpdateToast />}
    </Pictures>
  )
}
