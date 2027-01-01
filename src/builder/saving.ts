import { useEffect } from 'react'

// Keep a value in this browser. Wait for a pause in editing, but never lose
// the last edit on a reload. `pack` must be a constant function.
export function useSaving<T>(
  key: string,
  value: T,
  pack: (v: T) => unknown,
  report: (s: string) => void,
) {
  useEffect(() => {
    const save = () => {
      // Once saved, stop listening, so closing an old tab cannot undo newer work.
      window.removeEventListener('pagehide', save)
      try {
        localStorage.setItem(key, JSON.stringify(pack(value)))
        report('')
      } catch {
        report('This browser could not save your design. Download a copy to keep it.')
      }
    }
    const timer = setTimeout(save, 250)
    window.addEventListener('pagehide', save)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [key, value, pack, report])
}
