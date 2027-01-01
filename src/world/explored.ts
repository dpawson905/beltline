import { useSyncExternalStore } from 'react'

// The whole map shows unless the player asks to hide what they have not explored.
const key = 'beltline.exploredOnly'
const listeners = new Set<() => void>()
let only: boolean | undefined
function read() {
  if (only === undefined)
    try {
      only = localStorage.getItem(key) === 'on'
    } catch {
      only = false
    }
  return only
}
export function setExploredOnly(v: boolean) {
  only = v
  try {
    localStorage.setItem(key, v ? 'on' : 'off')
  } catch {
    /* Session only */
  }
  for (const f of listeners) f()
}
export const useExploredOnly = () =>
  useSyncExternalStore((f) => {
    listeners.add(f)
    return () => listeners.delete(f)
  }, read)
