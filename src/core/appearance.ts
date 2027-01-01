import { useSyncExternalStore } from 'react'
import { appWindow, isDesktop, isMac } from './desktop'

export type Appearance = 'system' | 'light' | 'dark'
const key = 'beltline.theme'
const listeners = new Set<() => void>()
let choice: Appearance = 'system'
let dark = false
// What the device prefers right now.
let system = false
const subscribe = (notify: () => void) => {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}
const valid = (v: string | null): Appearance => (v === 'light' || v === 'dark' ? v : 'system')
function apply(value: Appearance) {
  choice = value
  dark = value === 'dark' || (value === 'system' && system)
  const theme = dark ? 'dark' : 'light'
  const root = document.documentElement
  root.dataset.appearance = choice
  root.dataset.theme = theme
  root.style.colorScheme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#1e1e20' : '#f8f5ef')
  for (const notify of listeners) notify()
}
export function startAppearance() {
  const device = window.matchMedia('(prefers-color-scheme: dark)')
  system = device.matches
  let saved: Appearance = 'system'
  try {
    saved = valid(localStorage.getItem(key))
  } catch {
    /* Follow the device without storage. */
  }
  apply(saved)
  const follow = (isDark: boolean) => {
    system = isDark
    if (choice === 'system') apply('system')
  }
  if (isDesktop) {
    document.documentElement.dataset.desktop = isMac ? 'mac' : 'yes'
    // The window knows the system's theme on every platform. The web view may not.
    void appWindow()
      .then(async (w) => {
        await w.onThemeChanged((e) => follow(e.payload === 'dark'))
        const now = await w.theme()
        if (now) follow(now === 'dark')
      })
      .catch(() => device.addEventListener('change', () => follow(device.matches)))
  } else device.addEventListener('change', () => follow(device.matches))
  window.addEventListener('storage', (e) => {
    if (e.key === key || e.key === null) apply(valid(e.newValue))
  })
}
export function setAppearance(value: Appearance) {
  try {
    if (value === 'system') localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* Keep this session usable. */
  }
  apply(value)
}
export const useAppearance = () =>
  useSyncExternalStore(
    subscribe,
    () => choice,
    () => 'system' as const,
  )
export const useDark = () =>
  useSyncExternalStore(
    subscribe,
    () => dark,
    () => false,
  )
