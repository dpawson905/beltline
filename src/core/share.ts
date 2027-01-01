import { examplePlan } from './examples'
import { START_GUIDE } from './guideConfig'
import { readProject, type Project } from './project'
import type { BlueprintOptions } from './blueprint'
import { designers } from './catalog'

export type ConnectionFocus = { key: string; floor?: number }
export type Proposal = {
  project: Project
  view: 'planner' | 'guide'
  design?: BlueprintOptions
  focus?: ConnectionFocus
  preview?: 'stack'
}

const stackView = '&view=stack'
export function stackLink(url: string) {
  return url + stackView
}

export function connectionLink(url: string, key: string, floor?: number) {
  if (
    !/^[SML][1-9]\d{0,4}$/.test(key) ||
    (floor !== undefined && (!Number.isInteger(floor) || floor < 0 || floor > 999))
  )
    throw new Error('Invalid connection.')
  const plan = url.endsWith(stackView) ? url.slice(0, -stackView.length) : url
  return plan + '&part=' + key + (floor ? '&floor=' + floor : '')
}
// A URL fragment stays in the client. Notes and checklist state are private by
// default, even when the user chooses to share a design with an assistant.
export function encodeProposal(
  project: Project,
  design?: BlueprintOptions,
  view: Proposal['view'] = 'planner',
  progress = false,
) {
  const stored =
    view === 'planner' && project.route?.stack
      ? [project.guide, project.otherGuide].find((g) => g?.source === 'plan' && g.growth === 'up')
      : undefined
  const guide =
    stored ??
    project.guide ??
    (view === 'guide' ? { ...START_GUIDE, smoke: project.route?.smoke ?? START_GUIDE.smoke } : undefined)
  const include = progress && view === 'guide'
  const payload = {
    v: 1,
    view,
    progress: include || undefined,
    project: {
      ...project,
      otherGuide: undefined,
      guide: guide ? { ...guide, nodeId: undefined, done: include ? guide.done : [] } : undefined,
      checked: [],
      notes: '',
    },
    design,
  }
  const json = new TextEncoder().encode(JSON.stringify(payload))
  if (json.length > 46000)
    throw new Error('This plan is too large for a link. Export it as JSON instead.')
  return btoa(String.fromCharCode(...json))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}
export function decodeProposal(value: string): Proposal {
  if (value.endsWith(stackView)) {
    const data = readLink(value.slice(0, -stackView.length))
    if (data.design) throw new Error('Stack previews need a floor drawing.')
    return { ...data, preview: 'stack' }
  }
  // The optional suffix points at a drawing number. It is a view preference,
  // and never changes the production settings stored in the project.
  const link = /&part=([SML][1-9]\d{0,4})(?:&floor=([1-9]\d{0,2}))?$/i.exec(value)
  if (!link) return readLink(value)
  const proposal = readLink(value.slice(0, link.index))
  if (proposal.design) throw new Error('Connection links need a floor drawing.')
  return {
    ...proposal,
    focus: { key: link[1].toUpperCase(), floor: link[2] ? Number(link[2]) : undefined },
  }
}

function readLink(value: string): Proposal {
  const kit = value.match(/^[^#]*#kit=([a-z0-9]+)(?:&rate=([1-9]|10))?$/)
  if (kit) {
    const project = examplePlan(kit[1])
    if (kit[2]) {
      if (kit[1] !== 'plates4')
        throw new Error('Only the reinforced plate kit has an adjustable target.')
      project.rate = Number(kit[2])
    }
    return { project, view: kit[1] === 'plates4' ? 'planner' : 'guide' }
  }
  const code = value.includes('#plan=') ? value.split('#plan=')[1] : value
  if (code.length > 64000 || !/^[\w-]+$/.test(code)) throw new Error('Invalid Beltline plan link.')
  const raw = atob(code.replaceAll('-', '+').replaceAll('_', '/'))
  const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))))
  if (data.v !== 1) throw new Error('Unknown plan link version.')
  const project = readProject(data.project)
  project.notes = ''
  project.checked = []
  delete project.otherGuide
  if (project.guide) {
    delete project.guide.nodeId
    if (data.progress !== true || data.view !== 'guide') project.guide.done = []
  }
  const design = data.design
  if (!design) return { project, view: data.view === 'guide' ? 'guide' : 'planner' }
  const { tier, gap } = design
  if (!Number.isInteger(tier) || !designers[tier - 1] || !Number.isFinite(gap) || gap < 0 || gap > 8)
    throw new Error('Invalid designer settings in link.')
  return { project, view: 'planner', design: { tier, gap } }
}
