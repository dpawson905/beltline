import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// The optional private WSL cache is scoped to Chromium child processes.
// The web server, MCP client and the user's shell keep their normal environment.
export function chromiumOptions() {
  if (process.platform !== 'linux') return {}
  const cache = process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  const folder = join(cache, 'beltline', 'chromium-linux-' + process.arch)
  if (!existsSync(join(folder, 'libnspr4.so'))) return {}
  const search = [process.env.LD_LIBRARY_PATH, folder].filter(Boolean).join(':')
  return { env: { ...process.env, LD_LIBRARY_PATH: search } }
}
