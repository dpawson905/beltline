import connectors from 'satisfactory-blueprints/data/connectors.json?raw'
import templates from 'satisfactory-blueprints/data/templates.json?raw'

// Stands in for the few file functions the blueprint library uses.
const files: Record<string, string> = { 'connectors.json': connectors, 'templates.json': templates }
const named = (path: string) => files[path.split('/').at(-1)!]
export const existsSync = (path: string) => named(path) !== undefined
export function readFileSync(path: string) {
  if (!existsSync(path)) throw new Error('No such file: ' + path)
  return named(path)
}
export const join = (...parts: string[]) => parts.join('/')
export const resolve = join
export const dirname = (path: string) => path.split('/').slice(0, -1).join('/')
export const fileURLToPath = (url: string | URL) => new URL(url).pathname
