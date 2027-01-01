import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const base = fileURLToPath(new URL('../', import.meta.url))
if (process.platform !== 'win32') process.umask(0o077)
const project = join(base, 'tools/beltline-assets')
const os = { win32: 'win', linux: 'linux', darwin: 'osx' }[process.platform]
const rid = os + '-' + process.arch
const folder = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'beltline', 'reader', rid)
const reader = join(folder, 'Beltline.Assets' + (process.platform === 'win32' ? '.exe' : ''))
const marker = join(folder, 'source.sha256')
const hash = createHash('sha256')
for (const name of readdirSync(project)
  .filter((n) => /\.(cs|csproj)$/.test(n))
  .sort())
  hash.update(readFileSync(join(project, name)))
const revision = hash.digest('hex')
const options = {
  stdio: 'inherit',
  env: { ...process.env, DOTNET_BUNDLE_EXTRACT_BASE_DIR: join(folder, 'runtime') },
}
// --reader builds the reader for this computer, --reader --app packs it for an installer.
if (process.argv[2] === '--reader') {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const publish = spawnSync(
    'dotnet',
    [
      'publish',
      project,
      '-c',
      'Release',
      '-r',
      rid,
      '--self-contained',
      'true',
      '-p:PublishSingleFile=true',
      '-p:IncludeNativeLibrariesForSelfExtract=true',
      '-p:DebugType=none',
      '-p:InvariantGlobalization=true',
      '-o',
      folder,
    ],
    options,
  )
  if (publish.error) throw new Error('Install the .NET 10 SDK to build the standalone reader.')
  if (publish.status !== 0) process.exit(publish.status || 1)
  writeFileSync(marker, revision)
  if (process.argv[3] === '--app') {
    const packed = join(base, 'src-tauri/reader')
    mkdirSync(packed, { recursive: true })
    writeFileSync(join(packed, 'pictures.gz'), gzipSync(readFileSync(reader), { level: 9 }))
  }
  console.log('Local artwork reader ready for ' + rid + '.')
  process.exit(0)
}
const install =
  process.argv[2] ||
  process.env.SATISFACTORY_DIR ||
  [
    'D:/SteamLibrary/steamapps/common/Satisfactory',
    'C:/Program Files (x86)/Steam/steamapps/common/Satisfactory',
    '/mnt/d/SteamLibrary/steamapps/common/Satisfactory',
    '/mnt/c/Program Files (x86)/Steam/steamapps/common/Satisfactory',
  ].find((p) => existsSync(join(p, 'CommunityResources/FactoryGame.usmap')))
if (!install) throw new Error('Supply the Satisfactory installation directory after npm run assets --')
const cache = resolve(
  process.env.BELTLINE_ART ||
    join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'beltline', 'v1'),
)
mkdirSync(cache, { recursive: true, mode: 0o700 })
const args = [resolve(install), cache, join(base, 'src/core/catalog.json')]
const ready = existsSync(reader) && existsSync(marker) && readFileSync(marker, 'utf8') === revision
const p = ready
  ? spawnSync(reader, args, options)
  : spawnSync('dotnet', ['run', '-c', 'Release', '--project', project, '--', ...args], options)
if (p.error) throw new Error('Install the .NET 10 SDK to refresh local game artwork.')
if (p.status !== 0) process.exit(p.status || 1)
console.log('Private game art cache ready at ' + cache + '. Reload Beltline to use it.')
