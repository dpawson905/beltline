// Runs solely inside the downloaded companion. No network requests.
const appearance = document.querySelector('select[aria-label="Appearance"]')
const scheme = matchMedia('(prefers-color-scheme: dark)')
const themeKey = 'beltline.theme'
function applyAppearance() {
  const choice = appearance.value
  document.documentElement.dataset.theme =
    choice === 'dark' || (choice === 'system' && scheme.matches) ? 'dark' : 'light'
}
try {
  const saved = localStorage.getItem(themeKey)
  appearance.value = saved === 'dark' || saved === 'light' ? saved : 'system'
} catch {
  /* Keep the device default. */
}
appearance.addEventListener('change', () => {
  try {
    if (appearance.value === 'system') localStorage.removeItem(themeKey)
    else localStorage.setItem(themeKey, appearance.value)
  } catch {
    /* Keep the selection for this visit. */
  }
  applyAppearance()
})
scheme.addEventListener('change', applyAppearance)
applyAppearance()

const stages = Array.from(document.querySelectorAll('article'))
const tabs = Array.from(document.querySelectorAll('nav button'))
const pads = { split: 'split4', upgrade: 'upgrade4', compact: 'plates4' }
const method = (id) => (id === group[id] ? 'hand' : pads[group[id]] === id ? 'pad' : 'tower')
const group = {
  split4: 'split',
  upgrade4: 'upgrade',
  plates4: 'compact',
  split: 'split',
  upgrade: 'upgrade',
  compact: 'compact',
  starter: 'split',
  dedicated: 'upgrade',
  balanced: 'compact',
  manifold: 'compact',
}
const key = 'beltline.iron.companion.v1'
let state = { active: 'split', split: 0, upgrade: 0, compact: 0 }
try {
  const data = JSON.parse(localStorage.getItem(key))
  if (data && stages.some((t) => t.dataset.stage === data.active)) state = data
} catch {
  /* Local files may lack storage access. */
}

function version(id, way) {
  if (way === 'hand') return id
  if (way === 'pad') return pads[id]
  return id === 'split'
    ? 'starter'
    : id === 'upgrade'
      ? 'dedicated'
      : state.shared === 'manifold'
        ? 'manifold'
        : 'balanced'
}
function trace(floor, id) {
  const related = new Set()
  for (const line of floor.querySelectorAll('[data-from]')) {
    const incoming = line.dataset.to === id
    const attached = incoming || line.dataset.from === id
    line.classList.toggle('dim', !!id && !attached)
    line.classList.toggle('inward', !!id && incoming)
    line.classList.toggle('outward', !!id && attached && !incoming)
    if (attached) related.add(incoming ? line.dataset.from : line.dataset.to)
  }
  for (const part of floor.querySelectorAll('[data-part]')) {
    const active = part.dataset.part === id
    part.setAttribute('aria-pressed', String(active))
    part.classList.toggle('dim', !!id && !active && !related.has(part.dataset.part))
  }
  for (const li of floor.querySelectorAll('[data-key]'))
    li.classList.toggle('marked', li.dataset.key === id)
  floor.querySelector('[data-advice]').hidden = !!id
  for (const panel of floor.querySelectorAll('[data-route]')) panel.hidden = panel.dataset.route !== id
}
function selectPart(part) {
  const floor = part.closest('[data-floor]')
  trace(floor, part.getAttribute('aria-pressed') === 'true' ? '' : part.dataset.part)
}
document.addEventListener('keydown', (event) => {
  const part = event.target.closest('[data-part]')
  if (part && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    selectPart(part)
  }
})
function show(stage, move = 0, floor = 0) {
  const way = method(stage)
  if (stage === 'balanced' || stage === 'manifold') state.shared = stage
  for (const b of document.querySelectorAll('[data-way]'))
    b.setAttribute('aria-pressed', String(b.dataset.way === way))
  document.querySelector('[data-variants]').hidden = !(way === 'tower' && group[stage] === 'compact')
  for (const b of document.querySelectorAll('[data-version]'))
    b.setAttribute('aria-pressed', String(b.dataset.version === stage))
  state.active = stage
  const current = stages.find((t) => t.dataset.stage === stage)
  const steps = Array.from(current.querySelectorAll('[data-index]'))
  const old = Number.isInteger(state[stage]) ? state[stage] : 0
  const index = Math.min(steps.length - 1, Math.max(0, old + move))
  state[stage] = index
  for (const t of stages) t.hidden = t !== current
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.id === group[stage]))
  for (const [i, step] of steps.entries()) step.hidden = index !== i
  const deck = floor || +steps[index].dataset.deck
  for (const btn of current.querySelectorAll('[data-change]'))
    btn.setAttribute('aria-pressed', String(+btn.dataset.change === deck))
  for (const s of current.querySelectorAll('[data-floor]')) s.hidden = +s.dataset.floor !== deck
  trace(current.querySelector('[data-floor]:not([hidden])'), '')
  current.querySelector('[data-action=prev]').disabled = !index
  current.querySelector('[data-action=next]').textContent =
    index === steps.length - 1 ? 'Start again' : 'Next step →'
  try {
    localStorage.setItem(key, JSON.stringify(state))
  } catch {
    /* Session only */
  }
}
document.addEventListener('click', (event) => {
  const part = event.target.closest('[data-part]')
  if (part) {
    selectPart(part)
    return
  }
  const button = event.target.closest('button')
  if (!button) return
  const { id, action, change } = button.dataset
  if (button.hasAttribute('data-clear')) trace(button.closest('[data-floor]'), '')
  else if (button.dataset.follow) {
    if (button.dataset.deck) show(state.active, 0, +button.dataset.deck)
    const floor = document.querySelector('article:not([hidden]) [data-floor]:not([hidden])')
    trace(floor, button.dataset.follow)
    floor.querySelector('[data-route]:not([hidden]) button')?.focus({ preventScroll: true })
  } else if (id) show(version(id, method(state.active)))
  else if (button.dataset.way) show(version(group[state.active], button.dataset.way))
  else if (button.dataset.version) show(button.dataset.version)
  else if (action === 'prev') show(state.active, -1)
  else if (action === 'next') show(state.active, button.textContent === 'Start again' ? -100 : 1)
  else if (action === 'print') window.print()
  else if (change) show(state.active, 0, +change)
})
show(state.active)
