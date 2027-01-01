import { tmpdir } from 'node:os'
import { dirname, basename } from 'node:path'
import { rm } from 'node:fs/promises'
export default async function teardown() {
  const folder = process.env.BELTLINE_E2E_TMP
  if (folder && dirname(folder) === tmpdir() && /^beltline-e2e-[\w-]{6}$/.test(basename(folder)))
    await rm(folder, { recursive: true, force: true })
}
