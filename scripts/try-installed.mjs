// Installs what was just built and opens it, so a broken installer is never published.
//   windows | linux | mac    the files in installers/
//   update                   the version before this one, which must then update itself
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const what = process.argv[2]
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const run = (program, args, options = {}) =>
  execFileSync(program, args, { stdio: 'inherit', ...options })
mkdirSync('screens', { recursive: true })
const powershell = (command) => run('powershell', ['-NoProfile', '-Command', command])
const windowsApp = join(process.env.LOCALAPPDATA ?? '', 'Beltline', 'beltline.exe')

function open(program, args = [], env = {}) {
  const app = spawn(program, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  app.on('exit', (code) => (app.ended = code ?? 'a signal'))
  app.on('error', (e) => (app.ended = e.message))
  return app
}
// Stays open, and shows something. A person can look at the picture afterwards.
async function look(name, app, shoot) {
  await wait(20_000)
  if (app.ended !== undefined) throw new Error(`${name} closed by itself: ${app.ended}`)
  shoot(resolve('screens', name + '.png'))
  console.log(name + ' opened and stayed open.')
}

// The page inside the Windows app can be driven like a browser.
async function page(app) {
  const { chromium } = await import('@playwright/test')
  for (let i = 0; i < 60; i++) {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => null)
    const found = browser?.contexts()[0]?.pages()[0]
    if (found) return { browser, page: found }
    await browser?.close()
    await wait(1000)
  }
  powershell(
    "Get-CimInstance Win32_Process -Filter \"Name like '%beltline%' or Name like '%webview2%'\" | Format-List ProcessId,CommandLine; Get-NetTCPConnection -State Listen -LocalPort 9222 -ErrorAction SilentlyContinue",
  )
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${resolve('screens/windows-failed.png')}')`,
  )
  throw new Error('The app did not show its window. Ended: ' + app?.ended)
}
// Windows ignores the usual setting for programs that run as an administrator, as they do here.
function debug() {
  const key = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'
  const value = '--remote-debugging-port=9222 --remote-allow-origins=*'
  run('reg', ['add', key, '/v', 'beltline.exe', '/t', 'REG_SZ', '/d', value, '/f'])
}
const shownVersion = async (p) => {
  await p.getByRole('button', { name: 'Help and game icons' }).click()
  const text = await p.locator('.setup-version').innerText()
  return /Beltline (\d+\.\d+\.\d+)/.exec(text)?.[1]
}

if (what === 'windows') {
  run(resolve('installers/Beltline-windows-setup.exe'), ['/S'])
  debug()
  const app = open(windowsApp)
  const { browser, page: p } = await page(app)
  await p.getByRole('heading', { name: 'Welcome to Beltline' }).waitFor()
  await p.screenshot({ path: 'screens/windows-start.png' })
  const shown = await shownVersion(p)
  if (shown !== version) throw new Error(`Shows version ${shown} instead of ${version}.`)
  // There is no game here. An empty one is enough to see that the reader starts.
  const game = mkdtempSync(join(tmpdir(), 'game-'))
  mkdirSync(join(game, 'CommunityResources'))
  mkdirSync(join(game, 'FactoryGame/Content/Paks'), { recursive: true })
  writeFileSync(join(game, 'CommunityResources/FactoryGame.usmap'), '')
  await p.getByLabel('Satisfactory folder').fill(game)
  await p.getByRole('button', { name: 'Use my game’s pictures' }).click()
  await p.getByText('A game update may need a newer Beltline').waitFor({ timeout: 60_000 })
  const log = readFileSync(join(homedir(), '.cache/beltline/reader/pictures.log'), 'utf8')
  if (!log.includes('CustomVersions.json')) throw new Error('The reader did not start:\n' + log)
  await p.screenshot({ path: 'screens/windows-setup.png' })
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: 'Show an example world' }).click()
  await p.getByRole('heading', { name: 'Example world' }).waitFor()
  await p.screenshot({ path: 'screens/windows-home.png' })
  await p.getByRole('button', { name: 'Design', exact: true }).click()
  await p.locator('.workspace canvas').first().waitFor()
  await wait(5000)
  await p.screenshot({ path: 'screens/windows-design.png' })
  if (app.ended !== undefined) throw new Error('The app closed by itself.')
  await browser.close()
  app.kill()
  console.log('The Windows app installs, opens and starts its picture reader.')
}
if (what === 'linux') {
  const shoot = (path) => {
    run('import', ['-window', 'root', path])
    const colors = execFileSync('identify', ['-format', '%k', path], { encoding: 'utf8' })
    if (Number(colors) < 100) throw new Error(path + ' shows an empty window.')
  }
  const screen = spawn('Xvfb', [':99', '-screen', '0', '1440x900x24'], { stdio: 'ignore' })
  process.env.DISPLAY = ':99'
  await wait(2000)
  run('chmod', ['+x', 'installers/Beltline-linux.AppImage'])
  const image = open('dbus-run-session', [resolve('installers/Beltline-linux.AppImage')], {
    APPIMAGE_EXTRACT_AND_RUN: '1',
  })
  await look('linux-appimage', image, shoot)
  run('pkill', ['-x', 'beltline'])
  run('sudo', ['apt-get', 'install', '-y', resolve('installers/Beltline-linux.deb')])
  const deb = open('dbus-run-session', ['/usr/bin/beltline'])
  await look('linux-deb', deb, shoot)
  run('pkill', ['-x', 'beltline'])
  // Fedora needs its own system.
  const script = `dnf install -y /in/Beltline-linux.rpm xorg-x11-server-Xvfb ImageMagick procps-ng dbus-daemon >/tmp/dnf.log 2>&1 || { tail -30 /tmp/dnf.log; exit 1; }
    Xvfb :98 -screen 0 1440x900x24 & sleep 2; export DISPLAY=:98
    dbus-run-session beltline & sleep 20
    import -window root /screens/linux-rpm.png; pgrep -x beltline
    test $(identify -format %k /screens/linux-rpm.png) -gt 100`
  run('docker', [
    ...['run', '--rm', '--security-opt', 'seccomp=unconfined'],
    ...['-v', resolve('installers') + ':/in:ro', '-v', resolve('screens') + ':/screens'],
    ...['fedora:latest', 'bash', '-ec', script],
  ])
  screen.kill()
}
if (what === 'mac') {
  const shoot = (path) => run('screencapture', ['-x', path])
  const mount = mkdtempSync(join(tmpdir(), 'disk-'))
  run('hdiutil', ['attach', '-nobrowse', '-mountpoint', mount, 'installers/Beltline-mac.dmg'])
  run('cp', ['-R', join(mount, 'Beltline.app'), '/Applications/'])
  run('hdiutil', ['detach', mount])
  run('codesign', ['--verify', '--deep', '--strict', '/Applications/Beltline.app'])
  run('lipo', [
    '/Applications/Beltline.app/Contents/MacOS/beltline',
    ...['-verify_arch', 'arm64', 'x86_64'],
  ])
  const app = open('/Applications/Beltline.app/Contents/MacOS/beltline')
  await look('mac', app, shoot)
  app.kill()
}
if (what === 'update') {
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
  const list = JSON.parse(gh('release', 'list', '--exclude-drafts', '--json', 'tagName'))
  const before = list.map((r) => r.tagName).find((tag) => tag !== 'v' + version)
  if (!before) {
    console.log('This is the first version, so there is nothing to update from.')
    process.exit(0)
  }
  gh('release', 'download', before, '--pattern', 'Beltline-windows-setup.exe', '--dir', 'before')
  run(resolve('before/Beltline-windows-setup.exe'), ['/S'])
  debug()
  const first = await page(open(windowsApp))
  const button = first.page.getByRole('status').getByRole('button', { name: 'Restart to update' })
  await button.waitFor({ timeout: 120_000 })
  await first.page.screenshot({ path: 'screens/update-offered.png' })
  await button.click().catch(() => {})
  // The installer replaces the app and opens it again.
  const product = () =>
    existsSync(windowsApp)
      ? execFileSync('powershell', [
          '-NoProfile',
          '-Command',
          `(Get-Item '${windowsApp}').VersionInfo.ProductVersion; (Get-Process beltline -ErrorAction SilentlyContinue).Count`,
        ])
          .toString()
          .trim()
          .split(/\s+/)
      : []
  for (let i = 0; i < 60; i++) {
    const [now, open] = product()
    if (now?.startsWith(version) && Number(open)) {
      console.log(`${before} updated itself to ${now} and opened again.`)
      process.exit(0)
    }
    await wait(2000)
  }
  throw new Error('The update did not finish: ' + product().join(' '))
}
// A closed app can leave helpers behind that would keep this script waiting.
process.exit(0)
