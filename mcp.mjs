// Resolve the server from this file, even if the host starts us in a different folder.
import { fileURLToPath } from 'node:url'
import { register } from 'tsx/esm/api'
register({ tsconfig: fileURLToPath(new URL('./tsconfig.json', import.meta.url)) })
await import('./mcp/server.ts')
