// Used by .github/workflows/release.yml.
//   collect    gather the installers a build made, under plain names
//   describe   write latest.json, which installed apps read to find updates
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const files = {
  'Beltline-windows-setup.exe': /-setup\.exe$/,
  'Beltline-linux.AppImage': /\.AppImage$/,
  'Beltline-linux.deb': /\.deb$/,
  'Beltline-linux.rpm': /\.rpm$/,
  'Beltline-mac.dmg': /\.dmg$/,
  'Beltline-mac.app.tar.gz': /\.app\.tar\.gz$/,
}
if (process.argv[2] === 'collect') {
  mkdirSync('installers', { recursive: true })
  const roots = ['release', 'universal-apple-darwin/release'].map((p) =>
    join('src-tauri/target', p, 'bundle'),
  )
  for (const root of roots.filter((p) => existsSync(p)))
    for (const kind of readdirSync(root))
      for (const name of readdirSync(join(root, kind)))
        for (const [plain, match] of Object.entries(files)) {
          const signature = name.endsWith('.sig')
          if (match.test(signature ? name.slice(0, -4) : name))
            copyFileSync(join(root, kind, name), join('installers', plain + (signature ? '.sig' : '')))
        }
  console.log(readdirSync('installers').join('\n'))
} else {
  const targets = {
    'windows-x86_64': 'Beltline-windows-setup.exe',
    'linux-x86_64': 'Beltline-linux.AppImage',
    'linux-x86_64-deb': 'Beltline-linux.deb',
    'linux-x86_64-rpm': 'Beltline-linux.rpm',
    'darwin-aarch64': 'Beltline-mac.app.tar.gz',
    'darwin-x86_64': 'Beltline-mac.app.tar.gz',
  }
  const notes = readFileSync('CHANGELOG.md', 'utf8')
    .split(/^## /m)
    .find((part) => part.startsWith(version + '\n'))
    ?.slice(version.length)
    .trim()
  if (!notes) throw new Error(`CHANGELOG.md has nothing about ${version}.`)
  for (const name of Object.keys(files))
    if (!existsSync(join('installers', name))) throw new Error(name + ' is missing.')
  const platforms = Object.fromEntries(
    Object.entries(targets).map(([target, name]) => [
      target,
      {
        // A missing signature stops the release here.
        signature: readFileSync(join('installers', name + '.sig'), 'utf8'),
        url: `https://github.com/dpawson905/beltline/releases/download/v${version}/${name}`,
      },
    ]),
  )
  writeFileSync(
    'installers/latest.json',
    JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2),
  )
  writeFileSync(
    'release-notes.md',
    `${notes}

## Which file?

- **Windows:** \`Beltline-windows-setup.exe\`. Windows may say it does not know the app. Choose **More info**, then **Run anyway**.
- **Linux:** \`Beltline-linux.AppImage\` runs anywhere after you allow it to run as a program. \`.deb\` is for Ubuntu 24.04, Debian 13 and newer, \`.rpm\` for Fedora.
- **Mac:** \`Beltline-mac.dmg\`, for Apple and Intel chips with macOS 13 or newer. The first time, open it, then choose **Open Anyway** under **System Settings → Privacy & Security**.

Beltline updates itself from then on. The other files here are for that.
`,
  )
}
