import { isDesktop } from '../core/desktop'
import { make } from '../desktop/make'

// Blueprint files are made by the local server, or inside the desktop app.
export async function makeRows<T>(kind: 'rows' | 'tower', input: unknown, signal: AbortSignal) {
  if (isDesktop) return make<T>({ kind, input }, signal)
  const res = await fetch('/__beltline/blueprints', {
    method: 'POST',
    signal,
    body: JSON.stringify(kind === 'tower' ? { tower: input } : input),
    headers: { 'Content-Type': 'application/json', 'X-Beltline-Local': 'preview-rows' },
  })
  if (!res.ok || !res.headers.get('Content-Type')?.includes('application/json')) throw new Error()
  return (await res.json()) as T
}
