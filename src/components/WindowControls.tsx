import { useEffect, useState } from 'react'
import { appWindow, isDesktop, isMac } from '../core/desktop'

// The desktop window has no frame of its own. These take the place of the system's buttons.
export function WindowControls() {
  const [full, setFull] = useState(false)
  const shown = isDesktop && !isMac
  useEffect(() => {
    if (!shown) return
    let live = true,
      stop = () => {}
    void appWindow().then(async (w) => {
      const check = async () => {
        const now = await w.isMaximized()
        if (live) setFull(now)
      }
      void check()
      const off = await w.onResized(() => void check())
      if (live) stop = off
      else off()
    })
    return () => {
      live = false
      stop()
    }
  }, [shown])
  if (!shown) return null
  return (
    <div className="window-controls" role="group" aria-label="Window">
      <button
        type="button"
        aria-label="Minimize"
        title="Minimize"
        onClick={() => void appWindow().then((w) => w.minimize())}
      >
        <svg viewBox="0 0 16 16">
          <path d="M3 11.500h10" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={full ? 'Restore' : 'Maximize'}
        title={full ? 'Restore' : 'Maximize'}
        onClick={() => void appWindow().then((w) => w.toggleMaximize())}
      >
        <svg viewBox="0 0 16 16">
          {full ? (
            <path d="M3 6h7v7H3zM6 6V3h7v7h-3" />
          ) : (
            <path d="M3 6.500V3h3.500M13 9.500V13H9.500M3 9.500V13h3.500M13 6.500V3H9.500" />
          )}
        </svg>
      </button>
      <button
        type="button"
        className="close"
        aria-label="Close"
        title="Close"
        onClick={() => void appWindow().then((w) => w.close())}
      >
        <svg viewBox="0 0 16 16">
          <path d="m3.500 3.500 9 9M12.500 3.500l-9 9" />
        </svg>
      </button>
    </div>
  )
}
