import { useState } from 'react'
import { Check, Copy, FileUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { examples, examplePlan } from '../core/examples'
import { nameOf, unit, fmt } from '../core/catalog'
import { INITIAL, importProject } from '../core/project'
import type { Projects } from '../core/useProjects'
import { Button, IconButton, Modal } from './UI'
import { CopyPlan } from './Proposal'
import { Picture } from './Picture'

export function ProjectMenu({
  library,
  onClose,
  onSwitch,
  view,
}: {
  view: 'planner' | 'guide'
  library: Projects
  onClose: () => void
  onSwitch: (page?: 'planner' | 'guide') => void
}) {
  const { project, projects, index, edit, add, remove, switchTo } = library
  const [action, mode] = useState<'new' | 'rename' | 'copy' | 'list'>('list')
  const [name, rename] = useState('')
  const [error, setError] = useState('')
  const [pending, confirm] = useState<number | null>(null)
  async function open(file?: File) {
    if (!file) return
    try {
      if (file.size > 2e6) throw new Error('This plan is too large. Open game files in Save explorer.')
      const p = importProject(await file.text())
      add(p)
      onSwitch(p.guide ? 'guide' : 'planner')
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? 'Choose a valid Beltline JSON plan.'
          : e instanceof Error
            ? e.message
            : 'Could not open this file.',
      )
    }
  }
  function submit() {
    if (!name.trim()) return
    if (action === 'rename') edit({ name: name.trim() })
    else
      add({
        ...(action === 'new' ? INITIAL : project),
        name: name.trim(),
        checked: [],
        ...(action === 'copy'
          ? { guide: project.guide && { ...project.guide, done: [] }, otherGuide: undefined }
          : {}),
      })
    onSwitch(action === 'new' ? 'planner' : view)
  }
  if (action !== 'list')
    return (
      <Modal
        title={action === 'rename' ? 'Rename plan' : action === 'new' ? 'New plan' : 'Duplicate plan'}
        onClose={onClose}
        actions={
          <>
            <Button onClick={() => mode('list')}>Back</Button>
            <Button className="primary" onClick={submit} disabled={!name.trim()}>
              {action === 'rename' ? 'Save' : 'Create plan'}
            </Button>
          </>
        }
      >
        <label>
          Plan name
          <input
            className="field"
            data-focus
            value={name}
            maxLength={64}
            placeholder="Factory name"
            onChange={(e) => rename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
        </label>
      </Modal>
    )
  return (
    <Modal
      title="Your plans"
      onClose={onClose}
      actions={
        <>
          <label className="button file-button">
            <FileUp />
            Import plan
            <input
              type="file"
              accept=".json"
              onChange={(e) => {
                void open(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
          <Button
            onClick={() => {
              mode('new')
              rename('')
            }}
            className="primary"
          >
            <Plus /> New plan
          </Button>
        </>
      }
    >
      <p>
        Plans save automatically in this browser. Export a JSON copy to keep a backup or move to another
        device.
      </p>
      {projects.map((p, i) => (
        <div className="project-line" key={i}>
          <button
            className="pick-row"
            onClick={() => {
              switchTo(i)
              onSwitch(p.guide ? 'guide' : 'planner')
            }}
          >
            <Picture id={p.guide?.source === 'split' ? p.guide.resource : p.product} />
            <span>
              {p.name}
              <small>
                {p.guide?.source === 'split'
                  ? nameOf(p.guide.resource) +
                    ' · ' +
                    (p.guide.goals.length
                      ? 'Expansion'
                      : 'Split into ' + p.guide.branches.length + ' branches')
                  : fmt(p.rate) + ' ' + nameOf(p.product) + ' ' + unit(p.product)}
              </small>
            </span>
            {i === index && <Check />}
          </button>
          {i === index && (
            <>
              <IconButton
                label="Rename plan"
                onClick={() => {
                  mode('rename')
                  rename(p.name)
                }}
              >
                <Pencil />
              </IconButton>
              <IconButton
                label="Duplicate plan"
                onClick={() => {
                  mode('copy')
                  rename((p.name + ' copy').slice(0, 64))
                }}
              >
                <Copy />
              </IconButton>
            </>
          )}
          {projects.length > 1 && (
            <IconButton label={'Delete ' + p.name} onClick={() => confirm(i)}>
              <Trash2 />
            </IconButton>
          )}
        </div>
      ))}
      {pending !== null && (
        <div className="problem confirm">
          <span>Remove {projects[pending].name}?</span>
          <Button onClick={() => confirm(null)}>Cancel</Button>
          <Button
            onClick={() => {
              remove(pending)
              confirm(null)
            }}
          >
            Remove
          </Button>
        </div>
      )}
      <details className="starter-options">
        <summary>Iron starter guides</summary>
        <p>Add a separate plan for each stage. Start with one normal node and a Mk.1 miner.</p>
        {examples.map((e) => (
          <button
            className="pick-row"
            key={e.id}
            onClick={() => {
              add(examplePlan(e.id))
              onSwitch('guide')
            }}
          >
            <Picture id={e.id === 'split' ? 'Desc_OreIron_C' : 'Desc_IronPlateReinforced_C'} />
            <span>
              {e.name}
              <small>
                {e.short} · {e.floors} floors
              </small>
            </span>
            <Plus />
          </button>
        ))}
      </details>
      <CopyPlan project={project} view={view} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
