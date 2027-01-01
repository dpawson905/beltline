// True inside the desktop app, false in a browser.
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
// Pictures and map tiles come from the local server, or from the app itself.
type Internals = { convertFileSrc: (path: string, scheme: string) => string }
export const assets = isDesktop
  ? (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__
      .convertFileSrc('', 'beltline')
      .replace(/\/$/, '')
  : '/__beltline'
// A Mac keeps its own window buttons, on the left.
export const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)
export const appWindow = async () => (await import('@tauri-apps/api/window')).getCurrentWindow()
