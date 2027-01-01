// Opt in for just the Codex invocation started by the owner. Does not modify
// project trust or install a server into any user's global configuration.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const file = fileURLToPath(new URL('../mcp.mjs', import.meta.url))
const descriptor = `mcp_servers.beltline={command=${JSON.stringify(process.execPath)},args=[${JSON.stringify(file)}],startup_timeout_sec=45,tool_timeout_sec=120}`
const args = process.argv.slice(2)
const child = spawn('codex', ['-c', descriptor, ...args], { stdio: 'inherit' })
child.once('error', () => {
  console.error('Codex was not found. Use node mcp.mjs in a local MCP client.')
  process.exitCode = 1
})
child.once('exit', (code) => {
  process.exitCode = code ?? 1
})
